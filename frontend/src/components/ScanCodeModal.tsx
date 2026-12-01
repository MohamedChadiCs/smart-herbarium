import React, { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, QrCode, Search, StopCircle } from 'lucide-react';
import { api } from '../api/client';
import { ErrorBanner, Modal } from './Ui';

export interface ScannedSpecimen {
  specimenId: string;
  accessionCode: string;
  codeStatus: string;
  recordStatus: string;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<{ rawValue?: string }[]>;
}

function getBarcodeDetector(): BarcodeDetectorLike | null {
  const Ctor = (window as unknown as {
    BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
  }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    return new Ctor({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13'] });
  } catch {
    return null;
  }
}

export function ScanCodePanel({
  onResolved,
  onRawValue,
  submitLabel = 'Resolve Code',
  placeholder = 'HER-2026-000001 or http://localhost:5173/s/...',
  publicMode = false,
}: {
  onResolved?: (result: ScannedSpecimen, raw: string) => void;
  onRawValue?: (raw: string) => void;
  submitLabel?: string;
  placeholder?: string;
  publicMode?: boolean;
}) {
  const [value, setValue] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraInfo, setCameraInfo] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopCamera = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => () => stopCamera(), []);

  const resolveValue = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (publicMode && onRawValue) {
      onRawValue(trimmed);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ data: ScannedSpecimen }>('/scan', { value: trimmed });
      onResolved?.(res.data, trimmed);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  const startCamera = async () => {
    setError(null);
    setCameraInfo(null);
    const detector = getBarcodeDetector();
    if (!detector) {
      setCameraInfo('Live camera decoding requires Chrome or Edge BarcodeDetector. You can still type or scan with a USB barcode reader.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraInfo('Camera access is unavailable in this browser context.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });

      const scanFrame = async () => {
        if (!videoRef.current || !streamRef.current) return;
        try {
          if (videoRef.current.readyState >= 2) {
            const hits = await detector.detect(videoRef.current);
            const raw = hits[0]?.rawValue;
            if (raw) {
              setValue(raw);
              stopCamera();
              await resolveValue(raw);
              return;
            }
          }
        } catch {
          // ignore transient frame read errors
        }
        rafRef.current = requestAnimationFrame(() => {
          void scanFrame();
        });
      };
      rafRef.current = requestAnimationFrame(() => {
        void scanFrame();
      });
    } catch (err) {
      setError(err);
      stopCamera();
    }
  };

  const scanImageFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setCameraInfo(null);
    const detector = getBarcodeDetector();
    if (!detector) {
      setCameraInfo('Image barcode decoding requires Chrome or Edge BarcodeDetector.');
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      const hits = await detector.detect(bitmap);
      bitmap.close();
      const raw = hits[0]?.rawValue;
      if (!raw) {
        setCameraInfo('No QR code or Code 128 barcode was detected in that image.');
        return;
      }
      setValue(raw);
      await resolveValue(raw);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="stack">
      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {cameraInfo && <div className="alert alert-info">{cameraInfo}</div>}

      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void resolveValue(value);
        }}
      >
        <label className="field">
          <span className="field-label">QR URL, 16-char QR code, or Code 128 accession number</span>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <input
              className="input mono"
              style={{ flex: 1, minWidth: 220 }}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={placeholder}
              autoFocus
            />
            <button className="btn btn-primary" type="submit" disabled={loading || !value.trim()}>
              <Search size={15} /> {loading ? 'Resolving…' : submitLabel}
            </button>
          </div>
        </label>
      </form>

      <div className="row" style={{ flexWrap: 'wrap' }}>
        {!cameraActive ? (
          <button type="button" className="btn btn-tonal btn-sm" onClick={() => void startCamera()}>
            <Camera size={15} /> Scan with Camera
          </button>
        ) : (
          <button type="button" className="btn btn-danger btn-sm" onClick={stopCamera}>
            <StopCircle size={15} /> Stop Camera
          </button>
        )}

        <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
          <ImagePlus size={15} /> Scan Image File
          <input
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={(e) => void scanImageFile(e.target.files?.[0])}
          />
        </label>
      </div>

      {cameraActive && (
        <div
          style={{
            borderRadius: 16,
            overflow: 'hidden',
            border: '2px solid var(--md-sys-color-primary)',
            background: '#000',
            maxWidth: 420,
          }}
        >
          <video ref={videoRef} muted playsInline style={{ width: '100%', display: 'block' }} />
        </div>
      )}
    </div>
  );
}

export function ScanCodeModal({
  open,
  onClose,
  title = 'Scan Specimen Code',
  onResolved,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  onResolved: (result: ScannedSpecimen, raw: string) => void;
}) {
  return (
    <Modal title={title} open={open} onClose={onClose}>
      <div className="stack">
        <div className="row text-sm muted">
          <QrCode size={16} />
          <span>Point your camera, upload a label photo, or use a USB barcode scanner.</span>
        </div>
        <ScanCodePanel
          onResolved={(res, raw) => {
            onResolved(res, raw);
            onClose();
          }}
        />
      </div>
    </Modal>
  );
}
