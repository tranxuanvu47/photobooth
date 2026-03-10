import { Component, ViewChild, ElementRef, signal, inject, OnDestroy, AfterViewInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
// import * as fabric from 'fabric';
declare const fabric: any;
import { LayoutPickerComponent } from '../../shared/components/layout-picker/layout-picker.component';
import { FrameGalleryComponent } from '../../shared/components/frame-gallery/frame-gallery.component';
import { CanvasEditorComponent } from '../../shared/components/canvas-editor/canvas-editor.component';
import { EditorStateService } from '../../shared/services/editor-state.service';
import { ExportService } from '../../shared/services/export.service';
import { LayoutConfig, PRESETS } from '../../shared/models/layout.model';
import { Frame, FRAME_THEMES } from '../../shared/models/frame.model';

@Component({
  selector: 'app-editor',
  standalone: true,
  imports: [
    CommonModule,
    LayoutPickerComponent,
    FrameGalleryComponent,
    CanvasEditorComponent
  ],
  templateUrl: './editor.component.html',
  styleUrls: ['./editor.component.scss']
})
export class EditorComponent implements AfterViewInit, OnDestroy {
  @ViewChild(CanvasEditorComponent) canvasEditor!: CanvasEditorComponent;
  @ViewChild('video') videoElement!: ElementRef<HTMLVideoElement>;

  private readonly editorState = inject(EditorStateService);
  private readonly exportService = inject(ExportService);
  private readonly router = inject(Router);

  readonly activeTab = signal<'layout' | 'frame'>('layout');
  readonly selectedLayout = signal<LayoutConfig | null>(null);
  readonly selectedFrame = signal<Frame | null>(null);
  readonly canvas = signal<any | null>(null);
  readonly isExporting = signal<boolean>(false);
  readonly isProcessing = signal<boolean>(false);
  readonly isMobile = signal<boolean>(false);
  readonly cameraRotation = signal<number>(0); // 0, 90, 180, 270
  readonly availableCameras = signal<MediaDeviceInfo[]>([]);
  readonly selectedCameraId = signal<string>('');
  readonly isFrontCamera = signal<boolean>(true); // front camera is mirrored, back camera is not

  // Camera and capture state
  readonly isCapturing = signal<boolean>(false);
  readonly capturedPhotos = signal<string[]>([]);
  readonly currentPhotoIndex = signal<number>(0);
  readonly countdownValue = signal<number>(0);
  readonly totalPhotos = signal<number>(0);
  readonly countdownTime = signal<number>(3); // Default 3 seconds

  // Auto-Download State: ALWAYS TRUE
  readonly isAutoDownload = signal<boolean>(true);

  // Countdown time options (in seconds)
  readonly countdownOptions = [0, 1, 2, 3, 5, 10];

  private stream: MediaStream | null = null;
  private countdownInterval: any = null;
  private isEnumeratingCameras = false;

  // Computed transform for video element (Rotate + Mirror)
  get videoTransform(): string {
    // Only mirror for front camera (user-facing), back camera shows natural image
    const mirror = this.isFrontCamera() ? ' scaleX(-1)' : '';
    return `rotate(${this.cameraRotation()}deg)${mirror}`;
  }


  onLayoutSelected(layout: LayoutConfig): void {
    this.selectedLayout.set(layout);
    this.editorState.setLayout(layout);
    this.totalPhotos.set(layout.type);

    // Auto-select frame for calendar-polaroid layout (only 1 image in 1 frame)
    if (layout.preset === 'calendar-polaroid') {
      const calendarFrame = FRAME_THEMES.find(f => f.id === 'march-2026-calendar');
      if (calendarFrame) {
        this.selectedFrame.set(calendarFrame);
        this.editorState.setFrame(calendarFrame);
      }
    }

    // Auto-switch to frame tab after selecting layout
    this.activeTab.set('frame');
  }

  onFrameSelected(frame: Frame | null): void {
    this.selectedFrame.set(frame);
    this.editorState.setFrame(frame);
  }

  onCountdownTimeChange(event: Event): void {
    const selectElement = event.target as HTMLSelectElement;
    const value = parseInt(selectElement.value, 10);
    console.log('🔄 Countdown time changed to:', value, 'seconds');
    this.countdownTime.set(value);
  }

  rotateCamera(): void {
    const current = this.cameraRotation();
    const next = (current + 90) % 360;
    console.log('🔄 Camera rotation changed to:', next, 'degrees');
    this.cameraRotation.set(next);
  }

  async onCameraChange(event: Event): Promise<void> {
    const select = event.target as HTMLSelectElement;
    const deviceId = select.value;
    if (deviceId && deviceId !== this.selectedCameraId()) {
      this.selectedCameraId.set(deviceId);
      await this.startCamera(deviceId);
    }
  }

  private async enumerateCameras(): Promise<void> {
    if (this.isEnumeratingCameras) return;
    this.isEnumeratingCameras = true;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter(d => d.kind === 'videoinput');
      this.availableCameras.set(cameras);
      console.log('📷 Available cameras:', cameras.map(c => c.label || c.deviceId));
    } catch (err) {
      console.error('Failed to enumerate cameras:', err);
    } finally {
      this.isEnumeratingCameras = false;
    }
  }

  // Auto-download is enabled by default now

  onCanvasReady(canvas: any): void {
    console.log('Canvas ready event received');
    this.canvas.set(canvas);

    // Only add photos if we have captured photos (final canvas view, not preview)
    const photos = this.capturedPhotos();
    if (photos.length > 0) {
      this.isProcessing.set(true); // Start processing

      // Wait longer for frame overlay to load, then add photos
      setTimeout(() => {
        const layout = this.selectedLayout();
        const frame = this.selectedFrame();

        console.log('Adding photos to canvas:', photos.length, 'photos');
        console.log('Layout:', layout?.name, 'Slots:', layout?.slots.length);
        console.log('Frame:', frame?.name);

        if (this.canvasEditor && layout) {
          // Add photos with slight delay between each for smooth animation
          let processedCount = 0;

          photos.forEach((photo, index) => {
            setTimeout(() => {
              const slotId = layout.slots[index]?.id;
              console.log(`Adding photo ${index + 1} to slot ${slotId}`);
              this.canvasEditor.addImage(photo, slotId);

              processedCount++;
              if (processedCount === photos.length) {
                // All photos added, give a small buffer then finish processing
                setTimeout(async () => {
                  this.isProcessing.set(false);

                  // Auto-Download if enabled (Browser Default)
                  // Note: On mobile, browsers block programmatic downloads not triggered by user gesture
                  // So we skip auto-download on mobile - user taps Download button instead
                  if (this.isAutoDownload() && !this.isMobile()) {
                    console.log('⬇️ Auto-downloading (Desktop)...');
                    setTimeout(() => this.downloadImage(), 500);
                  } else if (this.exportService.hasSaveFolder()) {
                    // Keep Folder support as secondary option if user selected it
                    console.log('📂 Auto-saving to selected folder...');
                    await this.performAutoSave();
                  }
                }, 500);
              }
            }, index * 100); // Stagger by 100ms for smooth appearance
          });
        } else {
          console.error('Cannot add photos:', {
            hasEditor: !!this.canvasEditor,
            photosCount: photos.length,
            hasLayout: !!layout
          });
          this.isProcessing.set(false);
        }
      }, 500); // Increased delay to ensure frame overlay is loaded
    }
  }

  async selectSaveFolder(): Promise<void> {
    const success = await this.exportService.selectSaveFolder();
    if (success) {
      alert('Đã chọn thư mục lưu ảnh. Ảnh sẽ tự động lưu vào đây sau khi chụp.');
    }
  }

  async performAutoSave(): Promise<void> {
    try {
      if (!this.canvasEditor) return;

      const canvas = this.canvasEditor.getCanvas();
      if (!canvas) return;

      const canvasElement = canvas.getElement() as HTMLCanvasElement;
      const state = this.editorState.state$();

      const { blob, filename } = await this.exportService.exportAsImage(canvasElement, state);

      const saved = await this.exportService.saveToDirectory(blob, filename);
      if (saved) {
        console.log('✅ Auto-save successful');
        // Optional: Show small toast
      } else {
        console.warn('⚠️ Auto-save failed');
      }
    } catch (err) {
      console.error('Auto-save error:', err);
    }
  }

  async ngAfterViewInit(): Promise<void> {
    // Check mobile
    const userAgent = navigator.userAgent || navigator.vendor || (window as any).opera;
    if (/android/i.test(userAgent) || /iPad|iPhone|iPod/.test(userAgent)) {
      this.isMobile.set(true);
    }

    // Auto-select calendar layout and frame
    this.initializeCalendarLayout();

    // Start camera immediately when component loads
    await this.startCamera();

    // Listen for Enter key
    // Listen for Enter key
    this.setupKeyboardListeners();
  }

  private stopCamera(): void {
    if (this.stream) {
      this.stream.getTracks().forEach(track => track.stop());
      this.stream = null;
    }
  }

  private isCameraRestarting = false;


  checkOrientation(): void {
    if (!this.isMobile() || !this.stream || this.isCameraRestarting) return;

    // Simple landscape check
    const isLandscape = window.innerWidth > window.innerHeight;
    const track = this.stream.getVideoTracks()[0];
    const settings = track?.getSettings();

    // If we are in landscape, but stream is portrait (height > width)
    if (isLandscape && settings && settings.height && settings.width && settings.height > settings.width) {
      console.log('Orientation mismatch: Restarting camera for landscape');
      this.isCameraRestarting = true;
      // Small delay to let browser settle
      setTimeout(() => {
        this.startCamera().then(() => {
          this.isCameraRestarting = false;
        });
      }, 500);
    }
  }

  private initializeCalendarLayout(): void {
    // Create calendar-polaroid layout
    const calendarPreset = PRESETS['calendar-polaroid'];
    const calendarLayout: LayoutConfig = {
      ...calendarPreset,
      id: `layout-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
    };

    // Auto-select calendar layout
    this.selectedLayout.set(calendarLayout);
    this.editorState.setLayout(calendarLayout);
    this.totalPhotos.set(calendarLayout.type);

    // Auto-select March 2026 Calendar frame
    const calendarFrame = FRAME_THEMES.find(f => f.id === 'march-2026-calendar');
    if (calendarFrame) {
      this.selectedFrame.set(calendarFrame);
      this.editorState.setFrame(calendarFrame);
    }
  }

  private async startCamera(deviceId?: string): Promise<void> {
    this.stopCamera();

    try {
      let videoConstraints: MediaTrackConstraints;

      if (deviceId) {
        // Specific camera selected
        videoConstraints = {
          deviceId: { exact: deviceId },
          width: { ideal: this.isMobile() ? 1920 : 3840 },
          height: { ideal: this.isMobile() ? 1080 : 2160 }
        };
      } else if (this.isMobile()) {
        videoConstraints = {
          facingMode: 'user',
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        };
      } else {
        videoConstraints = {
          facingMode: 'user',
          width: { ideal: 3840 },
          height: { ideal: 2160 }
        };
      }

      this.stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false
      });

      // Track which camera is active and detect facing mode
      const activeTrack = this.stream.getVideoTracks()[0];
      const trackSettings = activeTrack?.getSettings();
      const activeDeviceId = trackSettings?.deviceId ?? '';
      this.selectedCameraId.set(activeDeviceId);

      // Detect if this is a front or back camera
      // facingMode 'user' = front camera (needs mirror), 'environment' = back camera (no mirror)
      const facingMode = trackSettings?.facingMode ?? 'user';
      this.isFrontCamera.set(facingMode !== 'environment');
      console.log('📷 Camera facing mode:', facingMode, '| Mirror:', facingMode !== 'environment');

      if (this.videoElement) {
        const video = this.videoElement.nativeElement;
        video.srcObject = this.stream;
        video.onloadedmetadata = () => {
          video.play();
          console.log('Camera started successfully');
        };
      }

      // Enumerate cameras AFTER first getUserMedia grants permission (labels become available)
      await this.enumerateCameras();
    } catch (err) {
      console.error('Camera error:', err);
      // Suppress alert on restart to avoid spamming
    }
  }

  private setupKeyboardListeners(): void {
    document.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Enter' && !this.isCapturing() && this.capturedPhotos().length === 0) {
        this.startCapture();
      }
    });
  }

  startCapture(): void {
    const layout = this.selectedLayout();
    if (!layout || this.isCapturing()) return;

    console.log('Starting capture sequence');
    this.isCapturing.set(true);
    this.capturedPhotos.set([]);
    this.currentPhotoIndex.set(0);
    this.totalPhotos.set(layout.type);

    // Start capture sequence immediately if no countdown, otherwise small delay
    const countdownSeconds = this.countdownTime();
    if (countdownSeconds === 0) {
      // No countdown - capture immediately
      this.captureNextPhoto();
    } else {
      // Small delay before starting countdown
      setTimeout(() => this.captureNextPhoto(), 100);
    }
  }

  private captureNextPhoto(): void {
    const currentIndex = this.currentPhotoIndex();
    const total = this.totalPhotos();

    if (currentIndex >= total) {
      // All photos captured
      this.finishCapture();
      return;
    }

    // Start countdown with user-selected time
    const countdownSeconds = this.countdownTime();
    console.log('🎯 Countdown time selected:', countdownSeconds, 'seconds');

    if (countdownSeconds === 0) {
      // No countdown, capture immediately
      console.log('⚡ No countdown - capturing immediately');
      this.countdownValue.set(0);
      this.performCapture();
      return;
    }

    // Set countdown value and start countdown
    console.log('⏱️ Starting countdown from', countdownSeconds, 'seconds');
    this.countdownValue.set(countdownSeconds);
    this.countdownInterval = setInterval(() => {
      const current = this.countdownValue();
      if (current <= 1) {
        clearInterval(this.countdownInterval);
        this.countdownValue.set(0);
        // Capture the photo
        this.performCapture();
      } else {
        this.countdownValue.set(current - 1);
      }
    }, 1000);
  }

  private performCapture(): void {
    if (!this.videoElement) {
      console.error('Video element not found');
      return;
    }

    const video = this.videoElement.nativeElement;

    if (!video.videoWidth || !video.videoHeight) {
      console.error('Video not ready:', video.videoWidth, 'x', video.videoHeight);
      return;
    }

    // Determine capture resolution
    let width = video.videoWidth;
    let height = video.videoHeight;

    // Desktop: Use full camera resolution without any cropping or resizing
    // Mobile: Limit to 1920px max dimension to prevent memory crashes
    const isDesktop = !this.isMobile();

    if (isDesktop) {
      console.log('🖥️ Desktop mode: Using full camera resolution', width, 'x', height);
    } else {
      // Mobile only: Scale down if video stream is too huge
      const maxDimension = 1920;
      if (width > maxDimension || height > maxDimension) {
        const ratio = width / height;
        if (width > height) {
          width = maxDimension;
          height = Math.round(width / ratio);
        } else {
          height = maxDimension;
          width = Math.round(height * ratio);
        }
      }
    }

    // Rotate 90 degrees if mobile AND in portrait mode
    const isPortrait = window.innerWidth < window.innerHeight;
    const rotate90 = this.isMobile() && isPortrait;

    // Crop strategy: Remove sides to get narrower photo without distortion
    let sourceW = width;
    let sourceH = height;
    let sourceX = 0;
    let sourceY = 0;

    if (isDesktop) {
      // Desktop: Crop horizontal sides to achieve target width
      // Target: 3226px from 3840px = keep 84% = crop 16% total (8% each side)
      const horizontalCropPercent = 0.08; // 8% from each side
      sourceX = width * horizontalCropPercent;
      sourceW = width * (1 - 2 * horizontalCropPercent); // 84% width = ~3226px
      // sourceH stays at 100% - no height change, no distortion

      console.log('✂️ Horizontal crop (no distortion):', {
        original: `${width}x${height}`,
        cropped: `${sourceW}x${sourceH}`,
        cropPercent: `${horizontalCropPercent * 100}% each side`
      });
    }

    if (!isDesktop) {
      // Mobile only: Optimize resolution
      const targetRatio = 4 / 3;
      const cropRatio = rotate90 ? 3 / 4 : 4 / 3;
      const sourceRatio = width / height;

      if (sourceRatio > cropRatio) {
        // Source is wider than target: Crop Width (sides)
        sourceW = height * cropRatio;
        sourceX = (width - sourceW) / 2;
      } else {
        // Source is taller than target: Crop Height (top/bottom)
        sourceH = width / cropRatio;
        sourceY = (height - sourceH) / 2;
      }
    }

    // Canvas dimensions will match the source dimensions (swapped if rotating)
    const canvas = document.createElement('canvas');

    if (rotate90) {
      canvas.width = sourceH;
      canvas.height = sourceW;
    } else {
      canvas.width = sourceW;
      canvas.height = sourceH;
    }

    console.log('📸 Capture canvas size:', canvas.width, 'x', canvas.height, isDesktop ? '(Full resolution)' : '(Mobile optimized)');

    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Enable high-quality image smoothing for crisp rendering
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      // For front camera: the video is CSS-mirrored for preview but the raw stream is not.
      // We need to flip the captured image horizontally to match what the user sees in preview.
      // For back camera: no mirroring needed - capture as-is.
      const shouldMirrorCapture = this.isFrontCamera();

      if (rotate90) {
        // Rotation Logic:
        // 1. Move origin to center of destination canvas
        ctx.translate(canvas.width / 2, canvas.height / 2);

        // 2. Rotate 90 degrees
        ctx.rotate(90 * Math.PI / 180);

        // 3. Mirror horizontally if front camera
        if (shouldMirrorCapture) {
          ctx.scale(-1, 1);
        }

        // 4. Draw image centered.
        ctx.drawImage(video, sourceX, sourceY, sourceW, sourceH, -sourceW / 2, -sourceH / 2, sourceW, sourceH);
      } else {
        if (shouldMirrorCapture) {
          // Flip canvas horizontally for front camera to match the mirrored preview
          ctx.translate(canvas.width, 0);
          ctx.scale(-1, 1);
        }
        // Draw video to canvas (full size on desktop, cropped on mobile)
        ctx.drawImage(video, sourceX, sourceY, sourceW, sourceH, 0, 0, sourceW, sourceH);
      }

      // Process image to ensure it's under 5MB
      const maxSizeBytes = 5 * 1024 * 1024; // 5MB
      let imageData = canvas.toDataURL('image/png'); // Default High Quality

      // Check size (base64 length * 0.75 is approx binary size)
      let approxSize = imageData.length * 0.75;

      console.log('Initial Capture Size:', (approxSize / 1024 / 1024).toFixed(2), 'MB');

      if (approxSize > maxSizeBytes) {
        console.warn('⚠️ Image too large, compressing...');

        // Try JPEG with high quality first (usually drastic reduction)
        imageData = canvas.toDataURL('image/jpeg', 0.95);
        approxSize = imageData.length * 0.75;
        console.log('JPEG 0.95 Size:', (approxSize / 1024 / 1024).toFixed(2), 'MB');

        // If still too big, scale down the canvas
        if (approxSize > maxSizeBytes) {
          let scale = 0.9;
          // Iteratively scale down until under limit
          while (approxSize > maxSizeBytes && scale > 0.1) {
            const newWidth = Math.floor(canvas.width * scale);
            const newHeight = Math.floor(canvas.height * scale);

            const scaledCanvas = document.createElement('canvas');
            scaledCanvas.width = newWidth;
            scaledCanvas.height = newHeight;
            const scaledCtx = scaledCanvas.getContext('2d');

            if (scaledCtx) {
              scaledCtx.imageSmoothingEnabled = true;
              scaledCtx.imageSmoothingQuality = 'high';
              scaledCtx.drawImage(canvas, 0, 0, newWidth, newHeight);

              // Use JPEG 0.9 for scaled versions
              imageData = scaledCanvas.toDataURL('image/jpeg', 0.90);
              approxSize = imageData.length * 0.75;
              console.log(`Scaled (${scale.toFixed(1)}) Size:`, (approxSize / 1024 / 1024).toFixed(2), 'MB');

              if (approxSize <= maxSizeBytes) break;

              scale -= 0.1;
            } else {
              console.error('Failed to create scaled context');
              break;
            }
          }
        }
      }

      console.log('Final image base64 length:', imageData.length);

      // Log the captured photo as base64
      const photoNumber = this.capturedPhotos().length + 1;
      console.log(`\n📸 ===== ẢNH ${photoNumber} VỪA CHỤP (BASE64) =====`);
      console.log(`Kích thước: ${(imageData.length * 0.75 / 1024 / 1024).toFixed(2)} MB`);
      console.log(`Độ dài base64: ${imageData.length} ký tự`);
      console.log(`Base64 Data:`);
      console.log(imageData);
      console.log(`===== KẾT THÚC ẢNH ${photoNumber} =====\n`);

      // Add to captured photos
      const photos = this.capturedPhotos();
      this.capturedPhotos.set([...photos, imageData]);

      console.log('Total photos captured:', this.capturedPhotos().length);

      // Move to next photo
      this.currentPhotoIndex.set(this.currentPhotoIndex() + 1);

      // Wait a bit then capture next
      // If no countdown for next photo, capture immediately, otherwise small delay
      const nextCountdown = this.countdownTime();
      const delay = nextCountdown === 0 ? 100 : 1500;
      setTimeout(() => this.captureNextPhoto(), delay);
    }
  }

  private finishCapture(): void {
    // Stop camera
    if (this.stream) {
      this.stream.getTracks().forEach(track => track.stop());
      this.stream = null;
    }

    this.isCapturing.set(false);
    this.isProcessing.set(true); // Show loading overlay immediately while transitioning

    // Log all captured photos as base64
    const photos = this.capturedPhotos();
    console.log('📸 ===== TẤT CẢ ẢNH ĐÃ CHỤP (BASE64) =====');
    console.log(`Tổng số ảnh: ${photos.length}`);
    photos.forEach((photo, index) => {
      console.log(`\n--- Ảnh ${index + 1} ---`);
      console.log(`Kích thước: ${(photo.length * 0.75 / 1024 / 1024).toFixed(2)} MB`);
      console.log(`Base64 Data:`);
      console.log(photo);
    });
    console.log('\n📸 ===== KẾT THÚC DANH SÁCH ẢNH =====');
  }

  async retakePhotos(): Promise<void> {
    this.capturedPhotos.set([]);
    this.currentPhotoIndex.set(0);
    this.countdownValue.set(0);
    this.isCapturing.set(false);

    // Restart camera if needed
    if (!this.stream) {
      await this.startCamera();
    }
  }

  async exportAndPrint(): Promise<void> {
    if (!this.canvasEditor) {
      return;
    }

    this.isExporting.set(true);

    try {
      const canvas = this.canvasEditor.getCanvas();
      if (!canvas) {
        throw new Error('Canvas not available');
      }

      const canvasElement = canvas.getElement() as HTMLCanvasElement;
      const state = this.editorState.state$();

      const { blob, url, filename } = await this.exportService.exportAsImage(canvasElement, state);

      // Save to state for printing
      const printId = Date.now().toString();
      localStorage.setItem(`print-${printId}`, url);

      // Navigate to print page
      this.router.navigate(['/print', printId]);
    } catch (err) {
      console.error('Export failed:', err);
      alert('Failed to export image. Please try again.');
    } finally {
      this.isExporting.set(false);
    }
  }

  async downloadImage(): Promise<void> {
    if (!this.canvasEditor) {
      alert('Canvas not available');
      return;
    }

    try {
      const canvas = this.canvasEditor.getCanvas();
      if (!canvas) {
        alert('Canvas not available');
        throw new Error('Canvas not available');
      }

      const canvasElement = canvas.getElement() as HTMLCanvasElement;
      const state = this.editorState.state$();

      // On mobile, reduce DPI to prevent memory crash (300 DPI = 3.125x scale is too large)
      if (this.isMobile()) {
        state.exportSettings.dpi = 150;
        state.exportSettings.quality = 0.85;
      }

      console.log(`Exporting with DPI=${state.exportSettings.dpi}, canvas=${canvasElement.width}x${canvasElement.height}`);

      const { blob, url, filename } = await this.exportService.exportAsImage(canvasElement, state);

      const sizeMB = (blob.size / 1024 / 1024).toFixed(2);
      console.log(`📥 Download: blob size = ${sizeMB} MB`);

      // Download the image
      const blobUrl = URL.createObjectURL(blob);

      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      setTimeout(() => document.body.removeChild(link), 1000);

      // Clean up
      setTimeout(() => {
        URL.revokeObjectURL(blobUrl);
        this.exportService.revokeUrl(url);
      }, 5000);
    } catch (err: any) {
      console.error('Download failed:', err);
      alert(`Download failed: ${err?.message || err}`);
    } finally {
      this.isExporting.set(false);
    }
  }

  async shareImage(): Promise<void> {
    if (!this.canvasEditor) {
      return;
    }

    this.isExporting.set(true);

    try {
      const canvas = this.canvasEditor.getCanvas();
      if (!canvas) {
        throw new Error('Canvas not available');
      }

      const canvasElement = canvas.getElement() as HTMLCanvasElement;
      const state = this.editorState.state$();

      const { blob, filename } = await this.exportService.exportAsImage(canvasElement, state);
      const shared = await this.exportService.shareFile(blob, filename);

      if (!shared) {
        // Fallback to download if sharing is not available
        await this.downloadImage();
      }
    } catch (err) {
      console.error('Share failed:', err);
      alert('Failed to share image. Please try again.');
    } finally {
      this.isExporting.set(false);
    }
  }

  startOver(): void {
    if (confirm('Are you sure you want to start over? All changes will be lost.')) {
      // Stop camera if running
      if (this.stream) {
        this.stream.getTracks().forEach(track => track.stop());
        this.stream = null;
      }

      if (this.countdownInterval) {
        clearInterval(this.countdownInterval);
      }

      this.editorState.reset();
      this.selectedLayout.set(null);
      this.selectedFrame.set(null);
      this.capturedPhotos.set([]);
      this.isCapturing.set(false);
      this.isProcessing.set(false);
      this.currentPhotoIndex.set(0);
      this.countdownValue.set(0);
      this.activeTab.set('layout');
    }
  }

  ngOnDestroy(): void {
    if (this.stream) {
      this.stream.getTracks().forEach(track => track.stop());
    }
    if (this.countdownInterval) {
      clearInterval(this.countdownInterval);
    }
  }
}

