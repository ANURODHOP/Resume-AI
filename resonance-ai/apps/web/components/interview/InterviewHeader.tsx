import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { X, Clock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Spinner } from '@/components/ui/Spinner';

interface InterviewHeaderProps {
  currentIdx: number;
  total: number;
  resumeName: string;
  interviewStartTime: number;
  isSubmitting: boolean;
}

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export const InterviewHeader: React.FC<InterviewHeaderProps> = ({
  currentIdx,
  total,
  resumeName,
  interviewStartTime,
  isSubmitting,
}) => {
  const router = useRouter();
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!interviewStartTime) return;
    const interval = setInterval(() => {
      setElapsed(Math.floor((Date.now() - interviewStartTime) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [interviewStartTime]);

  const progressPct = ((currentIdx + 1) / total) * 100;

  return (
    <header className="relative z-50 bg-[#09090B] border-b border-white/10 flex flex-col justify-end h-16">
      <div className="absolute inset-0 flex items-center justify-between px-6 lg:px-8">
        
        {/* Left: Branding & Session Info */}
        <div className="flex items-center gap-4">
          <div className="font-bold text-lg tracking-tight text-white flex items-center gap-3">
            Mock Interview
            <span className="w-1 h-1 rounded-full bg-white/20" />
            <span className="text-sm font-medium text-[#8b8aaa] max-w-[200px] truncate">
              {resumeName}
            </span>
          </div>
        </div>

        {/* Center: Progress Tracker (Hidden on small screens) */}
        <div className="hidden md:flex flex-col items-center justify-center absolute left-1/2 -translate-x-1/2 top-1/2 -translate-y-1/2">
          <div className="flex items-center gap-4 text-sm font-semibold text-white">
            <span className="text-[#7C3AED]">{currentIdx + 1}</span>
            <span className="text-[#4a4868]">/</span>
            <span className="text-[#8b8aaa]">{total}</span>
          </div>
        </div>

        {/* Right: Time Remaining & Exit */}
        <div className="flex items-center gap-6">
          {isSubmitting ? (
            <div className="flex items-center gap-2 text-sm font-bold text-[#7C3AED] animate-pulse">
              <Spinner size={16} /> Submitting...
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm font-medium text-[#8b8aaa]">
              <Clock className="w-4 h-4" />
              <span className="font-mono tracking-widest">{formatTime(elapsed)}</span>
            </div>
          )}
          
          <button
            onClick={() => confirm('Are you sure you want to exit? Your progress may be lost.') && router.push('/dashboard')}
            className="flex items-center gap-2 text-sm font-semibold text-[#8b8aaa] hover:text-white transition-colors py-1 px-3 rounded-md hover:bg-white/5"
          >
            Exit
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
      
      {/* Animated Progress Bar at the very bottom of the header */}
      <div className="h-0.5 w-full bg-white/5 relative z-10 overflow-hidden">
        <motion.div 
          className="absolute left-0 top-0 bottom-0 bg-[#7C3AED]" 
          initial={{ width: 0 }}
          animate={{ width: `${progressPct}%` }}
          transition={{ ease: "circOut", duration: 0.5 }}
        />
      </div>
    </header>
  );
};
