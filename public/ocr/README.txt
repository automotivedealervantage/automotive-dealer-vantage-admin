Files of the claim paper reader (src/components/ClaimScan.tsx) and the number plate reader (PlateScan.tsx). They run in the user's browser and are served from
this site, so no paper, no photo and no request goes to another company.

worker.min.js                       tesseract.js 7.0.0 (Apache-2.0), dist/
tesseract-core-simd-lstm.wasm.js    tesseract.js-core 7.x (Apache-2.0)
eng.traineddata.gz                  @tesseract.js-data/eng 1.0.0, 4.0.0_best_int (MIT)
pdf.worker.min.mjs, wasm/, fonts/   pdfjs-dist 6.5.438 (Apache-2.0; fonts: Foxit BSD, Liberation OFL), legacy/build, wasm, standard_fonts

After changing the version of tesseract.js or pdfjs-dist in package.json, copy these files again from node_modules.
