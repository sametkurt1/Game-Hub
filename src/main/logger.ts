import fs from 'fs';
import path from 'path';
import { getPaths } from './paths';

const MAX_LOG_SIZE = 1024 * 1024; // 1 MB

class Logger {
  private logFilePath: string | null = null;

  private getLogFile(): string {
    if (!this.logFilePath) {
      const paths = getPaths();
      this.logFilePath = path.join(paths.logsDir, 'main.log');
    }
    return this.logFilePath;
  }

  private rotateIfNeeded() {
    try {
      const file = this.getLogFile();
      if (fs.existsSync(file)) {
        const stats = fs.statSync(file);
        if (stats.size >= MAX_LOG_SIZE) {
          const backup = `${file}.1`;
          if (fs.existsSync(backup)) {
            fs.unlinkSync(backup);
          }
          fs.renameSync(file, backup);
        }
      }
    } catch (err) {
      console.error('Logger rotation failed:', err);
    }
  }

  private write(level: string, message: string, ...args: unknown[]) {
    const timestamp = new Date().toISOString();
    const formattedArgs = args.length > 0 ? ' ' + args.map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ') : '';
    const logLine = `[${timestamp}] [${level}] ${message}${formattedArgs}\n`;

    // Console output
    if (level === 'ERROR') {
      console.error(logLine.trimEnd());
    } else if (level === 'WARN') {
      console.warn(logLine.trimEnd());
    } else {
      console.log(logLine.trimEnd());
    }

    // File output
    try {
      this.rotateIfNeeded();
      fs.appendFileSync(this.getLogFile(), logLine, 'utf8');
    } catch {
      // Ignore disk logging errors to avoid crash loops
    }
  }

  info(message: string, ...args: unknown[]) {
    this.write('INFO', message, ...args);
  }

  warn(message: string, ...args: unknown[]) {
    this.write('WARN', message, ...args);
  }

  error(message: string, ...args: unknown[]) {
    this.write('ERROR', message, ...args);
  }

  debug(message: string, ...args: unknown[]) {
    this.write('DEBUG', message, ...args);
  }
}

export const logger = new Logger();
