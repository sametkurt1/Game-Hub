import { app } from 'electron';
import { execFile } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';

export class ShortcutService {
  /**
   * Get the current executable path of Game Hub.
   */
  private getTargetExe(): string {
    if (app.isPackaged) {
      return process.execPath;
    }
    const unpackedExe = path.join(process.cwd(), 'release', 'win-unpacked', 'Game Hub.exe');
    if (fs.existsSync(unpackedExe)) {
      return unpackedExe;
    }
    return process.execPath;
  }

  /**
   * Create a Windows shortcut (.lnk) at a specified destination.
   */
  private async createShortcut(
    shortcutPath: string,
    targetExe: string,
    iconPath?: string
  ): Promise<{ success: boolean; message: string }> {
    return new Promise((resolve) => {
      try {
        const workingDir = path.dirname(targetExe);
        const iconArg = iconPath && fs.existsSync(iconPath) ? iconPath : targetExe;

        // Escape double quotes for PowerShell
        const safeShortcut = shortcutPath.replace(/"/g, '`"');
        const safeTarget = targetExe.replace(/"/g, '`"');
        const safeWorking = workingDir.replace(/"/g, '`"');
        const safeIcon = iconArg.replace(/"/g, '`"');

        const psScript = `
          $WshShell = New-Object -ComObject WScript.Shell;
          $Shortcut = $WshShell.CreateShortcut("${safeShortcut}");
          $Shortcut.TargetPath = "${safeTarget}";
          $Shortcut.WorkingDirectory = "${safeWorking}";
          $Shortcut.IconLocation = "${safeIcon},0";
          $Shortcut.Description = "Game Hub - Oyun Kütüphanesi ve Başlatıcı";
          $Shortcut.Save();
        `;

        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
          (error) => {
            if (error) {
              console.error('PowerShell create shortcut error:', error);
              resolve({
                success: false,
                message: `Kısayol oluşturulamadı: ${error.message}`,
              });
            } else {
              resolve({
                success: true,
                message: 'Kısayol başarıyla oluşturuldu.',
              });
            }
          }
        );
      } catch (err: any) {
        resolve({
          success: false,
          message: `Kısayol oluşturma hatası: ${err?.message || 'Bilinmeyen hata'}`,
        });
      }
    });
  }

  /**
   * Create Game Hub desktop shortcut
   */
  public async createDesktopShortcut(customIconPath?: string): Promise<{ success: boolean; message: string }> {
    try {
      let desktopDir: string;
      try {
        desktopDir = app.getPath('desktop');
      } catch {
        desktopDir = path.join(process.env.USERPROFILE || '', 'Desktop');
      }

      const shortcutPath = path.join(desktopDir, 'Game Hub.lnk');
      const targetExe = this.getTargetExe();

      return await this.createShortcut(shortcutPath, targetExe, customIconPath);
    } catch (err: any) {
      return { success: false, message: err?.message || 'Masaüstü yolu alınamadı.' };
    }
  }

  /**
   * Create Game Hub Start Menu shortcut
   */
  public async createStartMenuShortcut(customIconPath?: string): Promise<{ success: boolean; message: string }> {
    try {
      // Start Menu Programs folder
      const appData = process.env.APPDATA || '';
      const startMenuPrograms = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
      const shortcutPath = path.join(startMenuPrograms, 'Game Hub.lnk');
      const targetExe = this.getTargetExe();

      return await this.createShortcut(shortcutPath, targetExe, customIconPath);
    } catch (err: any) {
      return { success: false, message: err?.message || 'Başlat Menüsü yolu alınamadı.' };
    }
  }
}
