import React, { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Maximize2, Minimize2, CheckCircle2, Loader2, PenLine } from 'lucide-react';

interface AnswerEditorProps {
  value: string;
  onChange: (val: string) => void;
  onCopy?: (e: React.ClipboardEvent) => void;
  onPaste?: (e: React.ClipboardEvent) => void;
  onCut?: (e: React.ClipboardEvent) => void;
  isSaving?: boolean;
}

export const AnswerEditor: React.FC<AnswerEditorProps> = ({
  value,
  onChange,
  onCopy,
  onPaste,
  onCut,
  isSaving,
}) => {
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [isFocused, setIsFocused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setCharCount(value.length);
    setWordCount(value.trim().split(/\s+/).filter(Boolean).length);
  }, [value]);

  const readingTime = Math.max(1, Math.ceil(wordCount / 130)); // approx 130 words per minute speaking

  const toggleFullscreen = () => {
    setIsFullscreen(!isFullscreen);
    setTimeout(() => {
      textareaRef.current?.focus();
    }, 100);
  };

  const EditorCore = (
    <div className={`flex flex-col h-full bg-[#111827] rounded-2xl overflow-hidden transition-all duration-500 border shadow-lg ${
      isFocused ? 'border-[#7C3AED]/70 shadow-[0_0_40px_rgba(124,58,237,0.15)] bg-[#18181B]' : 'border-white/10 hover:border-white/20'
    }`}>
      {/* Toolbar */}
      <div className="flex items-center justify-between px-8 py-5 border-b border-white/5 bg-black/20">
        <div className="flex items-center gap-3 text-sm font-semibold text-white tracking-wide">
          <PenLine className="w-4 h-4 text-[#7C3AED]" />
          Your Response
        </div>
        <div className="flex items-center gap-4 text-xs font-medium">
          <AnimatePresence mode="wait">
            {isSaving ? (
              <motion.span
                key="saving"
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                className="text-[#8b8aaa] flex items-center gap-1.5"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Autosaving...
              </motion.span>
            ) : (
              <motion.span
                key="saved"
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                className="text-[#22C55E] flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Saved
              </motion.span>
            )}
          </AnimatePresence>
          
          <button 
            onClick={toggleFullscreen}
            className="p-1.5 text-[#8b8aaa] hover:text-white hover:bg-white/10 rounded-md transition-colors"
            title={isFullscreen ? "Exit fullscreen" : "Expand to fullscreen"}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>
      
      {/* Editor Area */}
      <div className="relative flex-1 min-h-[500px]">
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          onCopy={onCopy}
          onPaste={onPaste}
          onCut={onCut}
          placeholder="Start typing your answer...&#10;&#10;Use STAR format if applicable (Situation, Task, Action, Result)."
          spellCheck={false}
          className="absolute inset-0 w-full h-full p-8 md:p-10 bg-transparent text-[#f8fafc] resize-none focus:outline-none font-sans text-lg md:text-[19px] leading-[1.7] placeholder:text-[#64748b] custom-scrollbar"
        />
      </div>

      {/* Status Bar */}
      <div className="flex items-center justify-between px-8 py-4 border-t border-white/5 bg-black/20 text-[13px] font-medium text-[#8b8aaa]">
        <div className="flex items-center gap-4">
          <span>{wordCount} words</span>
          <span className="w-1 h-1 rounded-full bg-white/20" />
          <span>{charCount} characters</span>
        </div>
        <div>
          ~{readingTime} min speaking time
        </div>
      </div>
    </div>
  );

  if (isFullscreen) {
    return (
      <div className="fixed inset-0 z-[1000] p-6 lg:p-12 bg-[#09090B]/95 backdrop-blur-xl animate-fade-in">
        <div className="max-w-5xl mx-auto h-full flex flex-col shadow-2xl">
          {EditorCore}
        </div>
      </div>
    );
  }

  return EditorCore;
};
