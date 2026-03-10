import { Injectable } from '@angular/core';
import { EditorState } from '../models/editor.model';

@Injectable({
  providedIn: 'root'
})
export class ExportService {
  async exportAsImage(
    canvas: HTMLCanvasElement,
    state: EditorState
  ): Promise<{ blob: Blob; url: string; filename: string }> {
    const { format, quality, dpi } = state.exportSettings;

    // Create high-resolution export canvas
    const exportCanvas = await this.createExportCanvas(canvas, dpi);

    return new Promise((resolve, reject) => {
      exportCanvas.toBlob(
        blob => {
          if (!blob) {
            reject(new Error('Failed to create blob'));
            return;
          }

          const url = URL.createObjectURL(blob);
          const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
          const filename = `photo-booth-${timestamp}.${format}`;

          resolve({ blob, url, filename });
        },
        `image/${format}`,
        quality
      );
    });
  }

  async exportAsPDF(
    canvas: HTMLCanvasElement,
    state: EditorState
  ): Promise<{ blob: Blob; url: string; filename: string }> {
    // For PDF export, we'll create a simple implementation
    // In production, consider using jsPDF library
    const { blob, url } = await this.exportAsImage(canvas, state);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `photo-booth-${timestamp}.pdf`;

    // For now, return as image blob (upgrade to actual PDF later with jsPDF)
    return { blob, url, filename };
  }

  private async createExportCanvas(sourceCanvas: HTMLCanvasElement, dpi: number): Promise<HTMLCanvasElement> {
    // Account for retina scaling: if the browser already scaled the canvas
    // by devicePixelRatio, we must divide out that factor to avoid double-scaling.
    // Multiply by 2 to reach the target 3750×5625 output (matching portrait size).
    const retinaScale = window.devicePixelRatio || 1;
    const scale = (dpi * 2) / (96 * retinaScale);
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = sourceCanvas.width * scale;
    exportCanvas.height = sourceCanvas.height * scale;

    const ctx = exportCanvas.getContext('2d', {
      alpha: true,
      willReadFrequently: false
    });
    if (!ctx) {
      throw new Error('Failed to get canvas context');
    }

    // Enable high-quality image smoothing for export
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Scale the context to draw at higher DPI
    ctx.scale(scale, scale);
    ctx.drawImage(sourceCanvas, 0, 0);

    return exportCanvas;
  }

  downloadFile(url: string, filename: string, blob?: Blob): void {
    if (blob) {
      // Use blob + FileReader to create data URL for better mobile compatibility
      const reader = new FileReader();
      reader.onloadend = () => {
        const link = document.createElement('a');
        link.href = reader.result as string;
        link.download = filename;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        // Delay removal to ensure download starts
        setTimeout(() => document.body.removeChild(link), 1000);
      };
      reader.readAsDataURL(blob);
    } else {
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      setTimeout(() => document.body.removeChild(link), 1000);
    }
  }

  async shareFile(blob: Blob, filename: string): Promise<boolean> {
    if (navigator.share && navigator.canShare) {
      try {
        const file = new File([blob], filename, { type: blob.type });

        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: 'Hoàng ❤️ Thư Wedding Photo Booth',
            text: 'Check out our Hoàng & Thư wedding photo booth creation!'
          });
          return true;
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          console.error('Share failed:', err);
        }
      }
    }
    return false;
  }

  revokeUrl(url: string): void {
    URL.revokeObjectURL(url);
  }

  // File System Access API Handle
  private directoryHandle: any = null;

  async selectSaveFolder(): Promise<boolean> {
    try {
      // @ts-ignore - File System Access API
      this.directoryHandle = await window.showDirectoryPicker();
      return true;
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        console.error('Failed to select directory:', err);
      }
      return false;
    }
  }

  hasSaveFolder(): boolean {
    return !!this.directoryHandle;
  }

  async saveToDirectory(blob: Blob, filename: string): Promise<boolean> {
    if (!this.directoryHandle) {
      return false;
    }

    try {
      // Check for read/write permissions
      // @ts-ignore
      const options = { mode: 'readwrite' };
      // @ts-ignore
      if ((await this.directoryHandle.queryPermission(options)) !== 'granted') {
        // @ts-ignore
        if ((await this.directoryHandle.requestPermission(options)) !== 'granted') {
          throw new Error('Permission denied');
        }
      }

      // Create file handle
      // @ts-ignore
      const fileHandle = await this.directoryHandle.getFileHandle(filename, { create: true });

      // Create writable stream
      // @ts-ignore
      const writable = await fileHandle.createWritable();

      // Write data
      // @ts-ignore
      await writable.write(blob);

      // Close file
      // @ts-ignore
      await writable.close();

      return true;
    } catch (err) {
      console.error('Save to directory failed:', err);
      return false;
    }
  }

  calculatePhysicalSize(width: number, height: number, dpi: number): { widthInches: number; heightInches: number } {
    return {
      widthInches: width / dpi,
      heightInches: height / dpi
    };
  }

  calculatePixelSize(widthInches: number, heightInches: number, dpi: number): { width: number; height: number } {
    return {
      width: Math.round(widthInches * dpi),
      height: Math.round(heightInches * dpi)
    };
  }
}

