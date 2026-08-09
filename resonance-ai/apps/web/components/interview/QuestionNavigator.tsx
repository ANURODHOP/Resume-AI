import React from 'react';
import { CheckCircle2, Circle, AlertCircle, Flag, ChevronRight } from 'lucide-react';
import { motion } from 'framer-motion';

export interface QuestionStatus {
  id: string;
  isAnswered: boolean;
  isMarkedForReview: boolean;
  isSkipped: boolean;
}

interface QuestionNavigatorProps {
  questions: QuestionStatus[];
  currentIndex: number;
  onJump: (index: number) => void;
}

export const QuestionNavigator: React.FC<QuestionNavigatorProps> = ({
  questions,
  currentIndex,
  onJump,
}) => {
  return (
    <div className="flex flex-col h-full bg-[#111827]">
      <div className="p-8 pb-6 border-b border-white/5">
        <h3 className="text-2xl font-extrabold text-white tracking-tight">Questions</h3>
        <p className="text-[13px] font-medium text-[#8b8aaa] mt-1.5">Navigate your interview</p>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-2">
        {questions.map((q, idx) => {
          const isCurrent = idx === currentIndex;
          const isCompleted = q.isAnswered;
          
          let StatusIcon = Circle;
          let iconColor = 'text-[#4a4868]'; // Not answered
          
          if (isCurrent) {
            StatusIcon = ChevronRight;
            iconColor = 'text-[#7C3AED]'; // Primary purple
          } else if (isCompleted) {
            StatusIcon = CheckCircle2;
            iconColor = 'text-[#22C55E]'; // Success green
          } else if (q.isSkipped) {
            StatusIcon = AlertCircle;
            iconColor = 'text-[#F59E0B]'; // Warning orange
          }

          return (
            <button
              key={idx}
              onClick={() => onJump(idx)}
              className={`w-full group flex items-center justify-between p-3.5 rounded-xl transition-all duration-300 text-left ${
                isCurrent
                  ? 'bg-[#18181B] border border-[#7C3AED]/30 shadow-md shadow-black/20'
                  : 'hover:bg-white/5 border border-transparent'
              }`}
            >
              <div className="flex items-center gap-3.5">
                <div className={`flex items-center justify-center w-7 h-7 rounded-full ${
                  isCurrent ? 'bg-[#7C3AED]/20 shadow-inner' : 'bg-black/20'
                }`}>
                  <StatusIcon className={`w-4 h-4 ${iconColor}`} />
                </div>
                <div>
                  <span className={`text-[15px] block leading-tight ${
                    isCurrent ? 'text-white font-bold' : 'text-[#a1a1aa] font-semibold'
                  }`}>
                    Question {idx + 1}
                  </span>
                  <span className={`text-[10px] font-bold uppercase tracking-widest block mt-1 ${
                    isCurrent ? 'text-[#a78bfa]' : 'text-[#64748b]'
                  }`}>
                    {isCurrent ? 'Current' : isCompleted ? 'Answered' : q.isSkipped ? 'Skipped' : 'Not Answered'}
                  </span>
                </div>
              </div>

              {q.isMarkedForReview && (
                <div className="flex items-center justify-center w-6 h-6 rounded-full bg-[#F59E0B]/10 text-[#F59E0B]">
                  <Flag className="w-3.5 h-3.5" />
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
