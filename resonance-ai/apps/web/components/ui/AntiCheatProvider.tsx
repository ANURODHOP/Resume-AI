'use client';

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { ViolationType, type InterviewViolation } from '@/lib/api';

type AntiCheatContextType = {
  violations: InterviewViolation[];
  warnings: number;
  addViolation: (type: ViolationType, severity: 'low' | 'medium' | 'high', metadata?: Record<string, unknown>) => void;
  clearViolations: () => void;
};

const AntiCheatContext = createContext<AntiCheatContextType | null>(null);

export const useAntiCheat = () => {
  const context = useContext(AntiCheatContext);
  if (!context) {
    throw new Error('useAntiCheat must be used within an AntiCheatProvider');
  }
  return context;
};

export const AntiCheatProvider: React.FC<{ children: React.ReactNode; onViolation?: (violation: InterviewViolation) => void }> = ({ children, onViolation }) => {
  const [violations, setViolations] = useState<InterviewViolation[]>([]);
  const [warnings, setWarnings] = useState(0);

  // Store onViolation in a ref so addViolation never changes identity when the
  // parent re-renders with a new inline function reference.
  const onViolationRef = useRef(onViolation);
  useEffect(() => { onViolationRef.current = onViolation; }, [onViolation]);

  const addViolation = useCallback((type: ViolationType, severity: 'low' | 'medium' | 'high', metadata?: Record<string, unknown>) => {
    const violation: InterviewViolation = {
      id: crypto.randomUUID(),
      type,
      timestamp: new Date().toISOString(),
      severity,
      metadata,
    };

    setViolations(prev => [...prev, violation]);

    if (severity === 'high' || severity === 'medium') {
      setWarnings(prev => prev + 1);
    }

    if (onViolationRef.current) {
      onViolationRef.current(violation);
    }
  // addViolation identity is now stable — no external deps that change
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearViolations = useCallback(() => {
    setViolations([]);
    setWarnings(0);
  }, []);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        addViolation(ViolationType.TAB_SWITCH, 'high');
      }
    };

    // WINDOW_BLUR: Only fire if the document is also hidden (not just a browser
    // dialog or devtools steal focus). Debounced 300ms to ignore transient focus
    // changes from camera permission popups appearing.
    let blurTimer: ReturnType<typeof setTimeout> | null = null;
    const handleBlur = () => {
      if (blurTimer) clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        // Double-check: only log if page is genuinely backgrounded
        if (document.visibilityState === 'hidden') {
          addViolation(ViolationType.WINDOW_BLUR, 'medium');
        }
      }, 300);
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      addViolation(ViolationType.RIGHT_CLICK, 'low');
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // Prevent F12, Ctrl+Shift+I, Ctrl+U (devtools shortcuts)
      if (
        e.key === 'F12' ||
        (e.ctrlKey && e.shiftKey && e.key === 'I') ||
        (e.ctrlKey && e.key === 'u')
      ) {
        e.preventDefault();
        addViolation(ViolationType.DEVTOOLS_SHORTCUT, 'high');
      }
    };

    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) {
        addViolation(ViolationType.FULLSCREEN_EXIT, 'high');
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      if (blurTimer) clearTimeout(blurTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  // addViolation is now stable — safe to list as dep without re-attach storms
  }, [addViolation]);

  return (
    <AntiCheatContext.Provider value={{ violations, warnings, addViolation, clearViolations }}>
      {children}
    </AntiCheatContext.Provider>
  );
};
