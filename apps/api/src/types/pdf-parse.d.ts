// The /lib/ entry avoids pdf-parse's index.js debug-mode side effect (it tries to
// read a bundled test PDF when imported as ESM). @types/pdf-parse only covers the
// package root, so declare the /lib/ path here.
declare module 'pdf-parse/lib/pdf-parse.js' {
  interface PdfParseResult {
    text: string;
    numpages: number;
    numrender: number;
    info: unknown;
    metadata: unknown;
    version: string;
  }
  function pdf(dataBuffer: Buffer | Uint8Array): Promise<PdfParseResult>;
  export default pdf;
}
