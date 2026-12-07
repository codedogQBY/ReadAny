declare module "*/foliate-js/epubcfi.js" {
  interface Part {
    index: number;
    id?: string;
    offset?: number;
  }
  type Steps = Part[][];
  type CFI = Steps | { parent: Steps; start: Steps; end: Steps };
  type Filter = (node: Node) => number;

  export const defaultCFIFilter: Filter;
  export function parse(cfi: string): CFI;
  export function fromRange(range: Range, filter?: Filter): string;
  export function toRange(doc: Document, parts: CFI, filter?: Filter): Range;
  export function toRange(
    doc: Document,
    parts: CFI,
    filter: Filter,
    options: { strict: true },
  ): Range | undefined;
}

declare module "*/foliate-js/view.js" {
  export class View extends HTMLElement {
    renderer: {
      getContents(): Array<{
        index: number;
        doc: Document;
        overlayer: { ranges(): Iterable<Range>; redraw(): void };
      }>;
    };
    lastLocation?: { range: Range };
    preserveContentRanges<T>(doc: Document, index: number, mutate: () => T): T;
  }
}
