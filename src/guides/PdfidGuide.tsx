import { APP_CONFIG } from '../config/appConfig';
import { PDFID_ONLINE } from './guideList';
import { GuidePage } from './GuidePage';

/** pdfid.py 0.2.10 on two of PDF Signal's own samples, shortened to the keywords that matter. */
const COMPARISON: readonly (readonly [name: string, plain: number, packed: number])[] = [
  ['/ObjStm', 0, 1],
  ['/JS', 1, 0],
  ['/JavaScript', 1, 0],
  ['/OpenAction', 1, 0],
  ['/AA', 0, 0],
  ['/Launch', 0, 0],
  ['/EmbeddedFile', 0, 0],
];

export function PdfidGuide() {
  return (
    <GuidePage guide={PDFID_ONLINE}>
      <h2>What PDFiD does</h2>
      <p>
        <a href={APP_CONFIG.pdfidSourceUrl} rel="noopener noreferrer">
          PDFiD
        </a>{' '}
        is a Python script by Didier Stevens. It does not open or render a PDF. It reads the bytes
        and counts words that matter to an analyst, such as <code>/JS</code>,{' '}
        <code>/OpenAction</code> and <code>/Launch</code>, so you can decide in seconds which files
        deserve a closer look.
      </p>

      <h2>How to run it in the browser</h2>
      <ol>
        <li>
          Open <a href="../">PDF Signal</a> and choose one PDF, or up to {APP_CONFIG.maxBatchFiles}{' '}
          at once. Each can be up to 10 MB.
        </li>
        <li>
          Go to “Keyword counts”. You can sort the table by risk or put it in the order PDFiD uses.
        </li>
        <li>Download the JSON report if you want to keep the counts with a ticket.</li>
      </ol>
      <p>
        The scan runs on your device, and the page is not allowed to open network connections. Files
        without a <code>%PDF</code> header are scanned only if you choose “Scan anyway”, which
        corresponds to <code>pdfid.py --force</code>.
      </p>

      <h2>Are the counts the same?</h2>
      <p>
        The counting rules follow pdfid.py 0.2.10 exactly, including names written with escape codes
        such as <code>/J#61vaScript</code>. Automated tests compare the two on 50 test files, and a
        one-time comparison on 400 real PDFs found no differences. PDF Signal is an independent
        project and is not affiliated with or endorsed by the author of PDFiD.
      </p>

      <h2>What a keyword count misses</h2>
      <p>
        Modern PDFs can store objects in compressed “object streams”. Words inside them are not
        visible in the bytes, so PDFiD cannot count them. These are its counts for two sample files
        that run the same harmless script when opened:
      </p>
      <div className="guide__table">
        <table>
          <thead>
            <tr>
              <th scope="col">Keyword</th>
              <th scope="col">Script in plain sight</th>
              <th scope="col">Script in an object stream</th>
            </tr>
          </thead>
          <tbody>
            {COMPARISON.map(([name, plain, packed]) => (
              <tr key={name}>
                <th scope="row">
                  <code>{name}</code>
                </th>
                <td>{plain}</td>
                <td>{packed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        In the second file only <code>/ObjStm</code> hints that something may be hidden. PDF Signal
        unpacks object streams, follows each action to what it does, and rates both files as high
        risk. The original PDFiD counts stay visible next to these findings. Both samples are on the{' '}
        <a href="../">start page</a>, so you can try this yourself.
      </p>

      <h2>When to use the original script</h2>
      <p>
        Use pdfid.py for files over 10 MB, for automation on the command line, or for its plugins.
        To read the objects and scripts themselves, continue with pdf-parser.py by the same author.
        PDF Signal reports what it finds but never shows the content of a document.
      </p>
    </GuidePage>
  );
}
