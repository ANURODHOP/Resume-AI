import React from 'react';
import { Camera, Mic, VolumeX, Shield, AlertTriangle, Eye, Video } from 'lucide-react';
import { InterviewCamera } from '@/components/ui/InterviewCamera';

interface RightPanelProps {
  violations: Array<{ severity: string; type: string }>;
  totalQuestions: number;
  answeredCount: number;
}

export const RightPanel: React.FC<RightPanelProps> = ({ violations, totalQuestions, answeredCount }) => {
  const highViolations = violations.filter(v => v.severity === 'high').length;
  
  return (
    <div className="flex flex-col h-full bg-[#111827] p-8 space-y-10 overflow-y-auto custom-scrollbar">
      
      {/* Camera Section */}
      <section>
        <h3 className="text-[11px] font-extrabold text-[#64748b] uppercase tracking-[0.15em] mb-4 flex items-center gap-2">
          <Video className="w-3.5 h-3.5" />
          Camera Preview
        </h3>
        <div className="relative rounded-2xl overflow-hidden bg-[#18181B] border border-white/5 aspect-video shadow-xl">
          <InterviewCamera />
          {/* Status Indicators overlaid on camera */}
          <div className="absolute top-3 right-3 flex flex-col gap-1.5">
            <div className="w-2.5 h-2.5 rounded-full bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.8)] animate-pulse" title="Recording" />
          </div>
          <div className="absolute bottom-3 left-3 flex items-center gap-2 px-2.5 py-1 bg-black/60 backdrop-blur-md rounded-lg text-white text-[11px] font-bold">
            <Mic className="w-3.5 h-3.5 text-green-400" />
            Active
          </div>
        </div>
      </section>

      {/* Proctoring Section */}
      <section>
        <h3 className="text-[11px] font-extrabold text-[#64748b] uppercase tracking-[0.15em] mb-4 flex items-center gap-2">
          <Shield className="w-3.5 h-3.5" />
          Proctoring Status
        </h3>
        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5 p-3.5 rounded-[14px] bg-[#18181B] border border-white/5 shadow-md">
            <span className="text-[10px] font-bold text-[#64748b] uppercase tracking-widest">Face</span>
            <div className="flex items-center gap-1.5 text-sm font-extrabold text-[#22C55E]">
              <Camera className="w-4 h-4" />
              Detected
            </div>
          </div>
          <div className="flex flex-col gap-1 p-3 rounded-xl bg-[#18181B] border border-white/5">
            <span className="text-[10px] font-semibold text-[#8b8aaa] uppercase tracking-wide">Mic</span>
            <div className="flex items-center gap-1.5 text-sm font-bold text-[#22C55E]">
              <Mic className="w-4 h-4" />
              Working
            </div>
          </div>
          <div className="flex flex-col gap-1 p-3 rounded-xl bg-[#18181B] border border-white/5">
            <span className="text-[10px] font-semibold text-[#8b8aaa] uppercase tracking-wide">Noise</span>
            <div className="flex items-center gap-1.5 text-sm font-bold text-[#3B82F6]">
              <VolumeX className="w-4 h-4" />
              Low
            </div>
          </div>
          <div className="flex flex-col gap-1 p-3 rounded-xl bg-[#18181B] border border-white/5">
            <span className="text-[10px] font-bold text-[#64748b] uppercase tracking-widest">Eye Contact</span>
            <div className="flex items-center gap-1.5 text-sm font-extrabold text-[#22C55E]">
              <Eye className="w-4 h-4" />
              Good
            </div>
          </div>
        </div>

        {/* Warnings Chip */}
        <div className={`mt-4 flex items-center justify-between p-4 rounded-[14px] border shadow-md ${
          highViolations > 0 
            ? 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#EF4444]' 
            : 'bg-[#18181B] border-white/5 text-[#8b8aaa]'
        }`}>
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" />
            <span className="text-sm font-bold">Warnings</span>
          </div>
          <span className="text-base font-black">{highViolations}</span>
        </div>
      </section>

      {/* Stats Section */}
      <section className="mt-auto pt-8 border-t border-white/5">
        <h3 className="text-[11px] font-extrabold text-[#64748b] uppercase tracking-[0.15em] mb-4">
          Session Stats
        </h3>
        <div className="flex justify-between items-center p-5 rounded-[14px] bg-[#18181B] border border-white/5 shadow-md">
          <div className="flex flex-col gap-0.5">
            <span className="text-[10px] font-bold text-[#64748b] uppercase tracking-widest">Completion</span>
            <span className="text-2xl font-black text-white">
              {Math.round((answeredCount / totalQuestions) * 100)}%
            </span>
          </div>
          <div className="w-14 h-14 rounded-full border-4 border-[#7C3AED]/20 relative flex items-center justify-center">
            <svg className="absolute inset-0 w-full h-full -rotate-90">
              <circle
                cx="50%"
                cy="50%"
                r="40%"
                fill="none"
                stroke="#7C3AED"
                strokeWidth="4"
                strokeDasharray="100"
                strokeDashoffset={100 - (answeredCount / totalQuestions) * 100}
                strokeLinecap="round"
                className="transition-all duration-500"
              />
            </svg>
            <span className="text-xs font-bold text-white">{answeredCount}</span>
          </div>
        </div>
      </section>

    </div>
  );
};
