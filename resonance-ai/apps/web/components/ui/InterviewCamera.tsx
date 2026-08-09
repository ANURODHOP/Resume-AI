'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useAntiCheat } from './AntiCheatProvider';
import { ViolationType } from '@/lib/api';

// Type definitions for the dynamically loaded cocoSsd library
declare global {
  interface Window {
    cocoSsd?: {
      load: () => Promise<cocoSsd.ObjectDetection>;
    };
    __tfScriptLoaded?: boolean;
    __cocoScriptLoaded?: boolean;
  }
}

// eslint-disable-next-line @typescript-eslint/no-namespace
namespace cocoSsd {
  export interface ObjectDetection {
    detect: (img: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement) => Promise<DetectedObject[]>;
    dispose?: () => void;
  }
  export interface DetectedObject {
    bbox: [number, number, number, number];
    class: string;
    score: number;
  }
}

// ── Module-level cooldown registry ───────────────────────────────────────────
// Tracks the last timestamp each violation type was fired.
// Prevents flooding the violations array with repetitive camera events
// (e.g., a phone sitting on the desk generating 600 PHONE_DETECTED events
// over a 30-minute interview run at 3-second intervals).
const VIOLATION_COOLDOWN_MS = 30_000; // 30 seconds between same-type violations
const lastViolationTimestamp: Partial<Record<ViolationType, number>> = {};

function canFireViolation(type: ViolationType): boolean {
  const now = Date.now();
  const last = lastViolationTimestamp[type] ?? 0;
  if (now - last >= VIOLATION_COOLDOWN_MS) {
    lastViolationTimestamp[type] = now;
    return true;
  }
  return false;
}

// ── Script loader with deduplication ─────────────────────────────────────────
// Uses window flags to avoid double-injecting scripts on component remount.
// The scripts stay in the DOM forever after first load (which is intentional —
// they're large ML libraries), but we only inject them once per page lifetime.
function loadScript(src: string, flagKey: keyof Window): Promise<void> {
  return new Promise((resolve, reject) => {
    // If already loaded successfully, resolve immediately
    if (window[flagKey]) {
      resolve();
      return;
    }

    // If a script tag with this src already exists (but hasn't signalled loaded yet),
    // wait rather than injecting a duplicate
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing) {
      existing.addEventListener('load', () => { (window as any)[flagKey] = true; resolve(); });
      existing.addEventListener('error', reject);
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => {
      (window as any)[flagKey] = true;
      resolve();
    };
    script.onerror = reject;
    document.body.appendChild(script);
  });
}

// ── Poll until window.cocoSsd is actually available ──────────────────────────
// The script onload fires when the file is parsed, but the global assignment
// inside the bundle is synchronous so it should be available — however a small
// poll guard makes this robust against any edge-case deferral.
function waitForCocoSsd(timeoutMs = 5000): Promise<NonNullable<Window['cocoSsd']>> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      if (window.cocoSsd) {
        resolve(window.cocoSsd);
      } else if (Date.now() > deadline) {
        reject(new Error('cocoSsd did not become available within timeout'));
      } else {
        setTimeout(check, 100);
      }
    };
    check();
  });
}

export const InterviewCamera: React.FC = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const modelRef = useRef<cocoSsd.ObjectDetection | null>(null);
  const detectionIntervalRef = useRef<number | null>(null);

  const [isReady, setIsReady] = useState(false);
  const [status, setStatus] = useState<'loading' | 'safe' | 'warning' | 'danger'>('loading');
  const [message, setMessage] = useState('Initializing camera...');

  const { addViolation } = useAntiCheat();

  const cleanup = useCallback(() => {
    if (detectionIntervalRef.current) {
      window.clearInterval(detectionIntervalRef.current);
      detectionIntervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (modelRef.current?.dispose) {
      try {
        modelRef.current.dispose();
      } catch (e) {
        // ignore dispose errors
      }
      modelRef.current = null;
    }
  }, []);

  const initCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }

      // Monitor if user physically revokes camera access after granting it
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        addViolation(ViolationType.CAMERA_LOST, 'high');
        setStatus('danger');
        setMessage('Camera disconnected!');
      });

      return true;
    } catch (err) {
      console.error('Camera access denied', err);
      addViolation(ViolationType.CAMERA_LOST, 'high');
      setStatus('danger');
      setMessage('Camera permission denied.');
      return false;
    }
  }, [addViolation]);

  const loadModels = useCallback(async () => {
    // Load TensorFlow first, then coco-ssd. Both calls are idempotent.
    await loadScript(
      'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@3.20.0/dist/tf.min.js',
      '__tfScriptLoaded',
    );
    await loadScript(
      'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.2/dist/coco-ssd.min.js',
      '__cocoScriptLoaded',
    );
    // Poll until the global is actually assigned (guards against any async quirks)
    return waitForCocoSsd();
  }, []);

  const runDetection = useCallback(async () => {
    if (!modelRef.current || !videoRef.current || videoRef.current.readyState !== 4) return;

    try {
      const predictions = await modelRef.current.detect(videoRef.current);

      let personCount = 0;
      let phoneDetected = false;

      for (const p of predictions) {
        if (p.class === 'person' && p.score > 0.5) personCount++;
        if (p.class === 'cell phone' && p.score > 0.5) phoneDetected = true;
      }

      if (phoneDetected) {
        setStatus('danger');
        setMessage('Phone detected');
        if (canFireViolation(ViolationType.PHONE_DETECTED)) {
          addViolation(ViolationType.PHONE_DETECTED, 'high');
        }
      } else if (personCount === 0) {
        setStatus('warning');
        setMessage('No person visible');
        if (canFireViolation(ViolationType.PERSON_MISSING)) {
          addViolation(ViolationType.PERSON_MISSING, 'medium');
        }
      } else if (personCount > 1) {
        setStatus('danger');
        setMessage('Multiple people detected');
        if (canFireViolation(ViolationType.MULTIPLE_PEOPLE)) {
          addViolation(ViolationType.MULTIPLE_PEOPLE, 'high');
        }
      } else {
        setStatus('safe');
        setMessage('Monitoring active');
      }
    } catch (e) {
      console.error('Detection error', e);
    }
  }, [addViolation]);

  useEffect(() => {
    let mounted = true;

    const setup = async () => {
      const hasCam = await initCamera();
      if (!hasCam || !mounted) return;

      try {
        const cocoSsdLib = await loadModels();
        if (!mounted) return;

        modelRef.current = await cocoSsdLib.load();
        if (!mounted) {
          // Component unmounted while model was loading — dispose immediately
          modelRef.current.dispose?.();
          modelRef.current = null;
          return;
        }

        setIsReady(true);
        setStatus('safe');
        setMessage('Monitoring active');

        detectionIntervalRef.current = window.setInterval(runDetection, 3000);
      } catch (e) {
        console.error('Failed to load TF models', e);
        if (mounted) {
          setMessage('Proctoring engine unavailable');
          setStatus('warning');
        }
      }
    };

    setup();

    return () => {
      mounted = false;
      cleanup();
    };
  }, [initCamera, loadModels, runDetection, cleanup]);

  let borderColor = 'var(--color-border-subtle)';
  if (status === 'safe') borderColor = 'var(--color-success)';
  if (status === 'warning') borderColor = 'var(--color-warning)';
  if (status === 'danger') borderColor = 'var(--color-error)';

  return (
    <div className="relative overflow-hidden rounded-lg bg-black" style={{ border: `2px solid ${borderColor}`, width: '100%', aspectRatio: '4/3' }}>
      <video
        ref={videoRef}
        muted
        playsInline
        className="h-full w-full object-cover"
        style={{ transform: 'scaleX(-1)' }}
      />
      <div className="absolute bottom-2 left-2 rounded-md bg-black/60 px-2 py-1 text-[10px] font-medium text-white backdrop-blur-sm">
        {message}
      </div>
      {!isReady && status === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/80 backdrop-blur-sm">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-t-transparent border-white mb-2"></div>
          <span className="text-xs text-white">Loading ML engine...</span>
        </div>
      )}
    </div>
  );
};
