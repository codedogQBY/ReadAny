use axum::{
    body::Bytes,
    extract::State,
    http::{HeaderMap, Method, StatusCode, Uri},
    routing::any,
    Router,
};
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State as TauriState};
use tokio::sync::{oneshot, Mutex};
use tower_http::cors::CorsLayer;
use uuid::Uuid;

#[derive(Clone)]
pub struct LanServerState {
    pub pending_requests: Arc<DashMap<String, oneshot::Sender<LanResponsePayload>>>,
    pub abort_handle: Arc<Mutex<Option<RunningServer>>>,
}

pub struct RunningServer {
    handle: tokio::task::JoinHandle<()>,
    port: u16,
}

/// Returns the port of an already-running server, or clears a finished task
/// so a new server can be started. A stale `Some(handle)` from a task that
/// already exited must never block future starts with "already running".
fn take_running_port(slot: &mut Option<RunningServer>) -> Option<u16> {
    match slot {
        Some(server) if !server.handle.is_finished() => Some(server.port),
        Some(_) => {
            if let Some(server) = slot.take() {
                server.handle.abort();
            }
            None
        }
        None => None,
    }
}

#[derive(Serialize, Clone)]
pub struct LanRequestPayload {
    pub req_id: String,
    pub method: String,
    pub path: String,
    pub headers: std::collections::HashMap<String, String>,
    pub body_base64: Option<String>,
}

#[derive(Deserialize, Debug)]
pub struct LanResponsePayload {
    pub status: u16,
    pub headers: std::collections::HashMap<String, String>,
    pub body_base64: Option<String>,
}

pub fn init(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    app.manage(LanServerState {
        pending_requests: Arc::new(DashMap::new()),
        abort_handle: Arc::new(Mutex::new(None)),
    });
    Ok(())
}

#[tauri::command]
pub async fn start_lan_server(
    port: u16,
    app: AppHandle,
    state: TauriState<'_, LanServerState>,
) -> Result<u16, String> {
    let mut handle_lock = state.abort_handle.lock().await;
    if let Some(bound_port) = take_running_port(&mut handle_lock) {
        return Ok(bound_port);
    }

    let pending = state.pending_requests.clone();
    
    let router = Router::new()
        .route("/{*path}", any(handler))
        .route("/", any(handler))
        .layer(CorsLayer::permissive())
        .with_state((app.clone(), pending));

    let addr = format!("0.0.0.0:{}", port);
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .map_err(|e| format!("Bind error: {}", e))?;
    let bound_port = listener.local_addr().unwrap().port();

    let server_handle = tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, router).await {
            eprintln!("LAN server error: {}", e);
        }
    });

    *handle_lock = Some(RunningServer {
        handle: server_handle,
        port: bound_port,
    });

    Ok(bound_port)
}

#[tauri::command]
pub async fn stop_lan_server(state: TauriState<'_, LanServerState>) -> Result<(), String> {
    let mut handle_lock = state.abort_handle.lock().await;
    if let Some(server) = handle_lock.take() {
        server.handle.abort();
        // Wait for the aborted task to drop the TcpListener so an immediate
        // restart on the same explicit port does not race with the old socket.
        let _ = server.handle.await;
    }
    state.pending_requests.clear();
    Ok(())
}

#[tauri::command]
pub async fn lan_server_respond(
    req_id: String,
    payload: LanResponsePayload,
    state: TauriState<'_, LanServerState>,
) -> Result<(), String> {
    if let Some((_, sender)) = state.pending_requests.remove(&req_id) {
        let _ = sender.send(payload);
    }
    Ok(())
}

async fn handler(
    State((app, pending)): State<(AppHandle, Arc<DashMap<String, oneshot::Sender<LanResponsePayload>>>)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    let req_id = Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();

    pending.insert(req_id.clone(), tx);

    let mut headers_map = std::collections::HashMap::new();
    for (name, value) in headers.iter() {
        if let Ok(val_str) = value.to_str() {
            headers_map.insert(name.as_str().to_string(), val_str.to_string());
        }
    }

    let body_base64 = if body.is_empty() {
        None
    } else {
        use base64::{engine::general_purpose, Engine as _};
        Some(general_purpose::STANDARD.encode(&body))
    };

    let payload = LanRequestPayload {
        req_id: req_id.clone(),
        method: method.as_str().to_string(),
        path: uri.path_and_query().map(|pq| pq.as_str()).unwrap_or(uri.path()).to_string(),
        headers: headers_map,
        body_base64,
    };

    let target_event = "lan-request";
    if let Err(e) = app.emit(target_event, payload) {
        eprintln!("Failed to emit {}: {}", target_event, e);
    }

    match tokio::time::timeout(std::time::Duration::from_secs(30), rx).await {
        Ok(Ok(res)) => {
            let mut response_builder = axum::response::Response::builder()
                .status(StatusCode::from_u16(res.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR));
            
            for (k, v) in res.headers {
                response_builder = response_builder.header(k, v);
            }

            let response_body = if let Some(b64) = res.body_base64 {
                use base64::{engine::general_purpose, Engine as _};
                match general_purpose::STANDARD.decode(b64) {
                    Ok(bytes) => axum::body::Body::from(bytes),
                    Err(_) => axum::body::Body::empty(),
                }
            } else {
                axum::body::Body::empty()
            };

            response_builder.body(response_body).unwrap_or_default()
        }
        _ => {
            pending.remove(&req_id);
            axum::response::Response::builder()
                .status(StatusCode::GATEWAY_TIMEOUT)
                .body(axum::body::Body::from("Gateway Timeout"))
                .unwrap()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reuses_running_server_port_instead_of_erroring() {
        let handle = tokio::spawn(async {
            std::future::pending::<()>().await;
        });
        let mut slot = Some(RunningServer { handle, port: 4567 });

        assert_eq!(take_running_port(&mut slot), Some(4567));
        assert!(slot.is_some());

        if let Some(server) = slot.take() {
            server.handle.abort();
        }
    }

    #[tokio::test]
    async fn clears_finished_server_before_restart() {
        let handle = tokio::spawn(async {});
        while !handle.is_finished() {
            tokio::task::yield_now().await;
        }
        let mut slot = Some(RunningServer { handle, port: 4567 });

        assert_eq!(take_running_port(&mut slot), None);
        assert!(slot.is_none());
    }
}
