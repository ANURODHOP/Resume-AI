import React from 'react';
import { motion } from 'framer-motion';
import type { InterviewQuestion } from '@/lib/api';

interface QuestionCardProps {
  question: InterviewQuestion;
  index: number;
  total: number;
}

export const QuestionCard: React.FC<QuestionCardProps> = ({ question, index, total }) => {
  const estimatedMins = question.maxWords > 0 ? Math.ceil(question.maxWords / 150) : 2;

  return (
    <motion.div 
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
      className="bg-[#18181B] rounded-[24px] p-8 md:p-10 shadow-2xl shadow-black/40 border border-white/10"
    >
      <div className="flex items-center gap-3 mb-6">
        <span className="px-3.5 py-1.5 bg-white/5 border border-white/5 rounded-full text-[11px] font-bold text-[#a78bfa] tracking-widest uppercase">
          {question.category || 'Behavioral'}
        </span>
        <span className="w-1 h-1 rounded-full bg-white/20" />
        <span className="text-xs font-medium text-[#4a4868] uppercase tracking-wider">
          {question.difficulty || 'Medium'}
        </span>
      </div>
      
      <h2 className="text-[28px] md:text-[34px] font-extrabold text-white leading-[1.3] tracking-tight mb-5">
        {question.title || question.question}
      </h2>
      
      {question.title && question.question && question.title !== question.question && (
        <p className="text-[17px] text-[#a1a1aa] leading-relaxed mb-6">
          {question.question}
        </p>
      )}

      <div className="flex items-center gap-2 mt-6 pt-6 border-t border-white/5 text-[#8b8aaa]">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
        <span className="text-[13px] font-medium tracking-wide">Estimated speaking time: {estimatedMins} min</span>
      </div>
    </motion.div>
  );
};
