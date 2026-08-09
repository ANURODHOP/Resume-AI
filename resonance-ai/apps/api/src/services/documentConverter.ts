import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { logger } from '../lib/logger.js';

const execAsync = promisify(exec);

let cachedBinaryPath: string | null | undefined = undefined;

/**
 * Auto-detects the LibreOffice binary path across Windows, Linux, and macOS.
 * Caches the result to avoid repeated filesystem checks or shell lookups.
 */
export function findLibreOfficeBinary(): string | null {
  if (cachedBinaryPath !== undefined) {
    return cachedBinaryPath;
  }

  // 1. Check explicit environment variable
  if (process.env['LIBREOFFICE_PATH']) {
    const envPath = process.env['LIBREOFFICE_PATH'];
    if (fs.existsSync(envPath)) {
      cachedBinaryPath = envPath;
      return cachedBinaryPath;
    }
    logger.warn({ envPath }, 'LIBREOFFICE_PATH specified in env but file does not exist.');
  }

  const platform = process.platform;
  const candidatePaths: string[] = [];

  if (platform === 'win32') {
    candidatePaths.push(
      'C:\\Program Files\\LibreOffice\\program\\soffice.com',
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
      'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.com',
      'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
      path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'LibreOffice\\program\\soffice.com'),
      path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'LibreOffice\\program\\soffice.exe'),
      path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'LibreOffice\\program\\soffice.com'),
      path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'LibreOffice\\program\\soffice.exe'),
    );
  } else if (platform === 'darwin') {
    candidatePaths.push(
      '/Applications/LibreOffice.app/Contents/MacOS/soffice',
      '/usr/local/bin/libreoffice',
      '/usr/local/bin/soffice',
      '/opt/homebrew/bin/libreoffice',
      '/opt/homebrew/bin/soffice',
    );
  } else {
    // Linux / POSIX
    candidatePaths.push(
      '/usr/bin/libreoffice',
      '/usr/bin/soffice',
      '/usr/local/bin/libreoffice',
      '/usr/local/bin/soffice',
      '/snap/bin/libreoffice',
      '/usr/lib/libreoffice/program/soffice',
    );
  }

  for (const candidate of candidatePaths) {
    if (fs.existsSync(candidate)) {
      cachedBinaryPath = candidate;
      return cachedBinaryPath;
    }
  }

  // Fallback to checking PATH via where/which if direct check fails
  try {
    const checkCmd = platform === 'win32' ? 'where soffice.exe' : 'which libreoffice || which soffice';
    const result = require('node:child_process').execSync(checkCmd, { stdio: 'pipe', encoding: 'utf8' }).trim();
    if (result) {
      const lines = result.split(/\r?\n/);
      const firstHit = lines[0]?.trim();
      if (firstHit && fs.existsSync(firstHit)) {
        cachedBinaryPath = firstHit;
        return firstHit;
      }
    }
  } catch {
    // Ignore execution errors from where/which
  }

  logger.warn('LibreOffice binary could not be found automatically.');
  cachedBinaryPath = null;
  return null;
}

function getTempWorkspace(): { workDir: string; profileDir: string } {
  const baseTempDir = path.join(process.cwd(), 'temp');
  if (!fs.existsSync(baseTempDir)) {
    fs.mkdirSync(baseTempDir, { recursive: true });
  }

  const id = crypto.randomUUID();
  const workDir = path.join(baseTempDir, `conv-${id}`);
  const profileDir = path.join(workDir, 'profile');
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });
  return { workDir, profileDir };
}

function cleanTempWorkspace(workDir: string): void {
  try {
    if (fs.existsSync(workDir)) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  } catch (err) {
    logger.warn({ err, workDir }, 'Failed to clean temporary directory after conversion');
  }
}

/**
 * Converts an input document buffer (PDF, DOCX) to the target format (docx, pdf) using LibreOffice headless.
 * Uses isolated user profile paths to safely support concurrent background conversions.
 */
async function performConversion(
  inputBuffer: Buffer,
  inputExt: 'pdf' | 'docx',
  targetFormat: 'docx' | 'pdf',
): Promise<Buffer> {
  const sofficePath = findLibreOfficeBinary();
  if (!sofficePath) {
    throw new Error(
      'LibreOffice executable not found on the system. Document conversion cannot proceed. Please install LibreOffice and ensure it is available in PATH or set LIBREOFFICE_PATH.',
    );
  }

  const { workDir, profileDir } = getTempWorkspace();
  const inputFileName = `input.${inputExt}`;
  const outputFileName = `input.${targetFormat}`;
  const inputFilePath = path.join(workDir, inputFileName);
  const outputFilePath = path.join(workDir, outputFileName);

  try {
    fs.writeFileSync(inputFilePath, inputBuffer);

    // Format URI for UserInstallation (Windows requires forward slashes and file:///)
    const profileUri = 'file:///' + profileDir.replace(/\\/g, '/').replace(/^\/?/, '');
    
    // Quote paths safely for shell execution
    const quotedBinary = `"${sofficePath}"`;
    const quotedOutDir = `"${workDir}"`;
    const quotedInput  = `"${inputFilePath}"`;
    const userInst     = `"-env:UserInstallation=${profileUri}"`;

    const cmd = `${quotedBinary} ${userInst} --headless --convert-to ${targetFormat} --outdir ${quotedOutDir} ${quotedInput}`;

    logger.debug({ cmd, inputExt, targetFormat }, 'Invoking LibreOffice headless conversion');

    const startTime = Date.now();
    await execAsync(cmd, { timeout: 45_000, cwd: workDir });
    const elapsedMs = Date.now() - startTime;

    if (!fs.existsSync(outputFilePath)) {
      throw new Error(
        `LibreOffice conversion completed without errors but did not produce expected output file: ${outputFileName}`,
      );
    }

    const outputBuffer = fs.readFileSync(outputFilePath);
    logger.info({ inputExt, targetFormat, elapsedMs, outSize: outputBuffer.length }, 'Document conversion successful');
    return outputBuffer;
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    logger.error({ err: errorMsg, inputExt, targetFormat }, 'LibreOffice document conversion failed');
    throw new Error(`Document conversion (${inputExt.toUpperCase()} → ${targetFormat.toUpperCase()}) failed: ${errorMsg}`);
  } finally {
    cleanTempWorkspace(workDir);
  }
}

function findPythonBinary(): string {
  if (process.env['PYTHON_PATH'] && fs.existsSync(process.env['PYTHON_PATH'])) {
    return process.env['PYTHON_PATH'];
  }
  const candidates = [
    path.join(process.cwd(), '../parser/.venv/Scripts/python.exe'),
    path.join(process.cwd(), 'apps/parser/.venv/Scripts/python.exe'),
    path.join(process.cwd(), '../parser/.venv/bin/python'),
    path.join(process.cwd(), 'apps/parser/.venv/bin/python'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

/**
 * Convert a PDF document to DOCX using Python pdf2docx library for high-fidelity layout preservation.
 */
export async function convertPdfToDocx(pdfBuffer: Buffer): Promise<Buffer> {
  const { workDir } = getTempWorkspace();
  const inputFilePath = path.join(workDir, 'input.pdf');
  const outputFilePath = path.join(workDir, 'output.docx');

  try {
    fs.writeFileSync(inputFilePath, pdfBuffer);
    const pythonBin = findPythonBinary();

    // Convert using Python pdf2docx engine (avoids LibreOffice Draw incompatibility with docx export)
    const pyScript = `from pdf2docx import Converter; cv = Converter('${inputFilePath.replace(/\\/g, '/')}'); cv.convert('${outputFilePath.replace(/\\/g, '/')}'); cv.close()`;
    const cmd = `"${pythonBin}" -c "${pyScript}"`;

    logger.debug({ cmd }, 'Invoking Python pdf2docx conversion');
    const startTime = Date.now();
    await execAsync(cmd, { timeout: 60_000, cwd: workDir });
    const elapsedMs = Date.now() - startTime;

    if (!fs.existsSync(outputFilePath)) {
      throw new Error('pdf2docx conversion completed but did not produce expected output DOCX file.');
    }

    const outputBuffer = fs.readFileSync(outputFilePath);
    logger.info({ elapsedMs, outSize: outputBuffer.length }, 'PDF to DOCX conversion successful via pdf2docx');
    return outputBuffer;
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    logger.error({ err: errorMsg }, 'PDF to DOCX document conversion failed');
    throw new Error(`Document conversion (PDF → DOCX) failed: ${errorMsg}`);
  } finally {
    cleanTempWorkspace(workDir);
  }
}

/**
 * Convert a DOCX document to PDF using LibreOffice headless mode.
 */
export async function convertDocxToPdf(docxBuffer: Buffer): Promise<Buffer> {
  return performConversion(docxBuffer, 'docx', 'pdf');
}

/**
 * Apply text fixes directly to a PDF using PyMuPDF (fitz).
 * This preserves 100% of the original layout, fonts, images, and formatting
 * by modifying text in-place without any intermediate format conversion.
 */
export async function applyFixesToPdf(
  pdfBuffer: Buffer,
  fixes: Array<{ original_text: string; fixed_text: string }>,
): Promise<{ buffer: Buffer; report: { applied: number; skipped: number; total: number; reports: unknown[] } }> {
  const { workDir } = getTempWorkspace();
  const inputPath = path.join(workDir, 'input.pdf');
  const outputPath = path.join(workDir, 'output.pdf');
  const fixesPath = path.join(workDir, 'fixes.json');

  try {
    fs.writeFileSync(inputPath, pdfBuffer);
    fs.writeFileSync(fixesPath, JSON.stringify(fixes), 'utf-8');

    const pythonBin = findPythonBinary();
    // The script lives at apps/api/scripts/pdf_text_replace.py
    const scriptPath = path.join(process.cwd(), 'scripts', 'pdf_text_replace.py');

    if (!fs.existsSync(scriptPath)) {
      throw new Error(`PDF text replacement script not found at: ${scriptPath}`);
    }

    const cmd = `"${pythonBin}" "${scriptPath}" "${inputPath}" "${outputPath}" "${fixesPath}"`;
    logger.debug({ cmd }, 'Invoking PyMuPDF direct PDF text replacement');

    const startTime = Date.now();
    const { stdout, stderr } = await execAsync(cmd, { timeout: 60_000, cwd: workDir });
    const elapsedMs = Date.now() - startTime;

    if (stderr) {
      logger.warn({ stderr: stderr.substring(0, 500) }, 'PyMuPDF stderr output');
    }

    if (!fs.existsSync(outputPath)) {
      throw new Error('PyMuPDF text replacement completed but did not produce output PDF.');
    }

    let report: { applied: number; skipped: number; total: number; reports: unknown[] };
    try {
      report = JSON.parse(stdout.trim());
    } catch {
      logger.warn({ stdout: stdout.substring(0, 200) }, 'Could not parse PyMuPDF JSON output');
      report = { applied: 0, skipped: fixes.length, total: fixes.length, reports: [] };
    }

    const outputBuffer = fs.readFileSync(outputPath);
    logger.info(
      { elapsedMs, applied: report.applied, skipped: report.skipped, outSize: outputBuffer.length },
      'Direct PDF text replacement complete',
    );

    return { buffer: outputBuffer, report };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    logger.error({ err: errorMsg }, 'Direct PDF text replacement failed');
    throw new Error(`PDF text replacement failed: ${errorMsg}`);
  } finally {
    cleanTempWorkspace(workDir);
  }
}
