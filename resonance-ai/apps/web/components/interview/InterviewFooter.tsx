import React, { useEffect } from 'react';
import { ArrowLeft, ArrowRight, Flag, Save, SkipForward, CheckCircle2 } from 'lucide-react';

interface InterviewFooterProps {
  currentIdx: number;
  total: number;
  isMarked: boolean;
  onPrev: () => void;
  onNext: () => void;
  onToggleMark: () => void;
  onSubmit: () => void;
}

export const InterviewFooter: React.FC<InterviewFooterProps> = ({
  currentIdx,
  total,
  isMarked,
  onPrev,
  onNext,
  onToggleMark,
  onSubmit
}) => {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Allow Ctrl+Enter to save/next, even in textareas
      if (e.ctrlKey && e.key === 'Enter') {
        e.preventDefault();
        if (currentIdx === total - 1) onSubmit();
        else onNext();
      }

      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;

      if (e.ctrlKey && e.key === 'ArrowLeft' && currentIdx > 0) {
        e.preventDefault();
        onPrev();
      } else if (e.ctrlKey && e.key === 'ArrowRight' && currentIdx < total - 1) {
        e.preventDefault();
        onNext();
      } else if (e.ctrlKey && e.key === 's') {
        e.preventDefault();
        // save draft handled by autosave usually, but we could explicitly save
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentIdx, total, onPrev, onNext, onSubmit]);

  return (
    <div className="fixed bottom-0 left-0 right-0 lg:left-[280px] xl:right-[340px] bg-[#09090B]/90 backdrop-blur-2xl border-t border-white/5 z-40 p-5 lg:px-12 flex items-center justify-between shadow-[0_-10px_40px_rgba(0,0,0,0.5)]">
      
      {/* Left Actions */}
      <div className="flex items-center gap-3">
        <button
          onClick={onPrev}
          disabled={currentIdx === 0}
          className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#8b8aaa] hover:text-white hover:bg-white/5 rounded-xl transition-all disabled:opacity-30 disabled:hover:bg-transparent"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden sm:inline">Previous</span>
        </button>
        
        <button
          onClick={onToggleMark}
          className={`flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-xl transition-all ${
            isMarked 
              ? 'bg-[#F59E0B]/10 text-[#F59E0B] hover:bg-[#F59E0B]/20' 
              : 'text-[#8b8aaa] hover:text-white hover:bg-white/5'
          }`}
        >
          <Flag className="w-4 h-4" />
          <span className="hidden sm:inline">{isMarked ? 'Marked' : 'Review'}</span>
        </button>
      </div>

      {/* Right Actions */}
      <div className="flex items-center gap-3">
        <button className="hidden sm:flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#8b8aaa] hover:text-white hover:bg-white/5 rounded-xl transition-all">
          <Save className="w-4 h-4" />
          Save Draft
        </button>

        {currentIdx < total - 1 ? (
          <>
            <button
              onClick={onNext}
              className="hidden md:flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#8b8aaa] hover:text-white hover:bg-white/5 rounded-xl transition-all"
            >
              <SkipForward className="w-4 h-4" />
              Skip
            </button>
            <button
              onClick={onNext}
              className="flex items-center gap-2 px-6 py-2.5 text-sm font-bold text-white bg-gradient-to-r from-[#7C3AED] to-[#5b21b6] rounded-xl hover:shadow-[0_0_20px_rgba(124,58,237,0.4)] transition-all"
            >
              Next
              <ArrowRight className="w-4 h-4" />
            </button>
          </>
        ) : (
          <button
            onClick={onSubmit}
            className="flex items-center gap-2 px-6 py-2.5 text-sm font-bold text-black bg-white rounded-xl hover:bg-gray-200 hover:shadow-[0_0_20px_rgba(255,255,255,0.3)] transition-all"
          >
            Finish Interview
            <CheckCircle2 className="w-4 h-4" />
          </button>
        )}
      </div>

    </div>
  );
};
