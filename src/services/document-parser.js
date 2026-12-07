'use strict';

/**
 * Zero-dependency Document & Transcript Parser (src/services/document-parser.js).
 * Supports drag-and-drop uploads of:
 * - Plain text / Markdown / CSV / JSON
 * - Word documents (.docx, .doc, .rtf) via macOS built-in `textutil`
 * - PDFs (.pdf) via macOS native Apple PDFKit + Vision OCR fallback on M3 Max
 * - Screenshots / Photos (.png, .jpg, .jpeg, .webp) via macOS native Apple Vision OCR
 */

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const SWIFT_PDF_AND_OCR = `
import Foundation
import PDFKit
import Vision
import AppKit

let args = CommandLine.arguments
guard args.count >= 2 else { exit(1) }
let path = args[1]
let url = URL(fileURLWithPath: path)
let ext = url.pathExtension.lowercased()

func ocrImage(_ cgImage: CGImage) -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try? handler.perform([request])
    let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    return lines.joined(separator: "\\n")
}

if ext == "pdf" {
    if let doc = PDFDocument(url: url) {
        var combined = ""
        for i in 0..<min(doc.pageCount, 12) {
            if let page = doc.page(at: i) {
                let text = page.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                if !text.isEmpty {
                    combined += text + "\\n"
                } else {
                    let thumb = page.thumbnail(of: NSSize(width: 1400, height: 1800), for: .mediaBox)
                    if let cg = thumb.cgImage(forProposedRect: nil, context: nil, hints: nil) {
                        combined += ocrImage(cg) + "\\n"
                    }
                }
            }
        }
        print(combined)
    }
} else if let img = NSImage(contentsOf: url),
          let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) {
    print(ocrImage(cg))
}
`;

async function extractTextFromFile({ filename = 'upload.txt', mimeType = '', base64Data = '', textData = '' } = {}) {
  if (textData && !base64Data) {
    return { filename, text: String(textData).trim(), method: 'plain-text' };
  }
  const buffer = Buffer.from(String(base64Data || ''), 'base64');
  if (!buffer.length) {
    throw Object.assign(new Error('Uploaded file is empty.'), { status: 400 });
  }
  if (buffer.length > 15 * 1024 * 1024) {
    throw Object.assign(new Error('File is too large (max 15 MB).'), { status: 413 });
  }

  const ext = path.extname(String(filename || '')).toLowerCase();
  const mime = String(mimeType || '').toLowerCase();

  // 1. Plain text, Markdown, CSV, JSON
  if (['.txt', '.md', '.csv', '.json'].includes(ext) || mime.startsWith('text/')) {
    return { filename, text: buffer.toString('utf8').trim(), method: 'utf8' };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'job-agent-doc-'));
  const safeExt = /^[.][a-z0-9]{1,6}$/.test(ext) ? ext : '.bin';
  const tmpFile = path.join(tmpDir, `${crypto.randomUUID()}${safeExt}`);
  try {
    await fs.writeFile(tmpFile, buffer, { mode: 0o600 });

    // 2. Word / RTF / HTML via macOS built-in `textutil`
    if (process.platform === 'darwin' && ['.docx', '.doc', '.rtf', '.rtfd', '.odt', '.html', '.htm'].includes(ext)) {
      const { stdout } = await execFileAsync('/usr/bin/textutil', ['-convert', 'txt', '-stdout', tmpFile], {
        timeout: 15_000,
        maxBuffer: 8 * 1024 * 1024,
      });
      return { filename, text: stdout.trim(), method: 'macos-textutil' };
    }

    // 3. PDF or Image Screenshot via macOS native PDFKit + Apple Vision OCR
    if (process.platform === 'darwin' && (['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.heic'].includes(ext) || mime === 'application/pdf' || mime.startsWith('image/'))) {
      const scriptFile = path.join(tmpDir, 'extract.swift');
      await fs.writeFile(scriptFile, SWIFT_PDF_AND_OCR, 'utf8');
      const { stdout } = await execFileAsync('/usr/bin/swift', [scriptFile, tmpFile], {
        timeout: 30_000,
        maxBuffer: 8 * 1024 * 1024,
      });
      const extracted = stdout.trim();
      if (extracted) {
        return { filename, text: extracted, method: ext === '.pdf' ? 'macos-pdfkit-vision' : 'macos-vision-ocr' };
      }
    }

    // Fallback: best-effort UTF-8 printable text extraction
    const fallback = buffer.toString('utf8').replace(/[^\x20-\x7E\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
    return { filename, text: fallback.slice(0, 20_000), method: 'fallback-strings' };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { extractTextFromFile };
