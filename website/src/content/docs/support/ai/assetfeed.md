---
draft: false
title: AssetFeed Configuration Guide
description: Use the AssetFeed embedding model as a remote embedding endpoint for semantic search.
---

[AssetFeed](https://assetfeed.com/models) provides text embedding, reranking and OCR models behind one API key. ReadAny can use its embedding model, `assetfeed/assetfeed-embed-v1`, for book semantic search through the OpenAI-compatible embeddings endpoint. You can try the model in the browser on the [AssetFeed embeddings page](https://assetfeed.com/models/embeddings).

## Get an API Key

1. Sign in at [assetfeed.com](https://assetfeed.com) and open [API Keys](https://assetfeed.com/api-keys)
2. Create an API key and copy it

Free accounts get 100 credits a month. See [pricing](https://assetfeed.com/pricing) for details.

:::warning
Please keep your API Key safe and do not share it with others.
:::

## Configure Embedding Model (Semantic Search)

1. Go to **Settings → Vector Model** and choose "Remote API" under Model Source
2. In the remote models section, click "Add Model"
3. Fill in the form:

| Field | Value |
|---|---|
| **Name** | AssetFeed |
| **Model ID** | `assetfeed/assetfeed-embed-v1` |
| **API Endpoint** | `https://api.assetfeed.com/api/v1/models/embeddings` |
| **API Key** | Your AssetFeed API key |

4. Save, then click "Test" to check the connection and detect the vector size
5. Turn on the switch to use this model

### Model Details

- Endpoint: OpenAI-compatible `POST /api/v1/models/embeddings`
- Vector size: 1024. ReadAny does not send a `dimensions` value, so the default size is used
- Up to 64 inputs per request (ReadAny sends 20)
- Queries are truncated at 512 tokens and documents at 1024 tokens

### Using the Model

After configuration:

1. Find the book in your library
2. Click "Vectorize", then "Start Vectorization"
3. Wait for processing to complete

Embedding data will be sent to AssetFeed servers for processing, and the index will be saved locally after completion. If you switch to another embedding model later, vectorize your books again.

## Troubleshooting

### API Key Invalid

**Symptoms**: "Unauthorized" or a 401 error when testing

**Solutions**:
- Confirm the API Key is copied without extra spaces
- Create a new key on the [API Keys](https://assetfeed.com/api-keys) page

### Insufficient Credits

**Symptoms**: A 402 error

**Solutions**:
- Check your credit balance in your AssetFeed account
- See [pricing](https://assetfeed.com/pricing) for plans

### Rate Limit

**Symptoms**: A 429 error

**Solutions**:
- Wait a moment and retry
