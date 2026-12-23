import { CHECK_PDF } from './guideList';
import { GuidePage } from './GuidePage';

export function CheckPdfGuide() {
  return (
    <GuidePage guide={CHECK_PDF}>
      <h2>Can a PDF contain malware?</h2>
      <p>
        Yes. A PDF can hold JavaScript, actions that start when the document is opened, commands
        that launch other programs, and attached files. Attackers have also used specially crafted
        images and fonts to exploit bugs in PDF readers. Many harmful PDFs contain none of this,
        though: they are ordinary documents with a link to a fake sign-in page.
      </p>

      <h2>Six steps, without opening the file</h2>
      <ol>
        <li>
          <strong>Leave it closed.</strong> Save the attachment if you need to, but do not
          double-click it. The preview in a mail program or file manager also reads the file.
        </li>
        <li>
          <strong>Check where it came from.</strong> Ask the sender through another channel, such as
          a phone number you already have. An unexpected invoice, delivery note or payment request
          is the usual disguise.
        </li>
        <li>
          <strong>Look at the full file name.</strong> <code>invoice.pdf.exe</code> is a program,
          not a PDF. Windows hides the last part of known file types unless you turn on file name
          extensions.
        </li>
        <li>
          <strong>Scan its structure.</strong> Choose the file in the{' '}
          <a href="../">PDF Signal scanner</a>. It is read inside your browser and is not uploaded.
          The result names scripts, automatic actions, launch commands and attachments, including
          those hidden in compressed parts of the file.
        </li>
        <li>
          <strong>Look up its hash.</strong> PDF Signal shows the SHA-256 hash under “File details”.
          Searching for it on a service such as VirusTotal tells you whether the same file is
          already known, without sending the document. No match only means nobody has submitted that
          exact file.
        </li>
        <li>
          <strong>Run your antivirus program on it.</strong> It knows malware that a structural scan
          cannot recognize, and the reverse is also true.
        </li>
      </ol>

      <h2>How to read the result</h2>
      <dl className="guide__terms">
        <div>
          <dt>High-risk indicators</dt>
          <dd>
            The file does something typical of attacks, such as running a script as soon as it
            opens. Do not open it. Pass it to your IT or security team if you have one.
          </dd>
        </div>
        <div>
          <dt>One or more indicators</dt>
          <dd>
            The file uses a feature worth a closer look. Forms often contain scripts for
            calculations, so compare the finding with what the document is supposed to be.
          </dd>
        </div>
        <div>
          <dt>No indicators</dt>
          <dd>
            Nothing PDF Signal checks for was found. That is not proof that the file is safe: links
            to fake websites, encrypted content and unknown reader bugs can go unnoticed.
          </dd>
        </div>
      </dl>

      <h2>Should you upload it to an online scanner?</h2>
      <p>
        Online antivirus scanners run many engines at once and are good at recognizing known
        malware. The cost is privacy: the file leaves your device, and some services share submitted
        files with security companies and researchers. Do not upload contracts, medical records or
        anything else confidential. Search for the hash instead.
      </p>

      <h2>If you have to open it anyway</h2>
      <ul>
        <li>Update your PDF reader or browser first. Many PDF exploits target old versions.</li>
        <li>Turn off JavaScript in the settings of your PDF reader.</li>
        <li>Use a virtual machine or another isolated environment if the file looks suspicious.</li>
        <li>Refuse any request to launch a program, enable a feature or sign in.</li>
      </ul>

      <h2>If you already opened it</h2>
      <p>
        An up-to-date reader blocks many attacks, but not all of them. Close the file, run a full
        antivirus scan, and install pending updates. If you typed a password on a page it linked to,
        change that password now. On a work device, tell your IT team, even if nothing seems wrong.
      </p>
    </GuidePage>
  );
}
