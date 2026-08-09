import React from 'react';
import { motion } from 'framer-motion';

interface InterviewLayoutProps {
  header: React.ReactNode;
  leftSidebar: React.ReactNode;
  mainContent: React.ReactNode;
  rightSidebar: React.ReactNode;
}

export const InterviewLayout: React.FC<InterviewLayoutProps> = ({
  header,
  leftSidebar,
  mainContent,
  rightSidebar,
}) => {
  return (
    <div className="fixed inset-0 z-[500] bg-[#09090B] text-[#ededf5] flex flex-col font-sans overflow-hidden">
      {header}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Sidebar - Hidden on mobile/tablet, shown on lg screens */}
        <aside className="w-[280px] border-r border-white/10 bg-[#111827] hidden lg:flex flex-col">
          {leftSidebar}
        </aside>

        {/* Center Panel - Main Content */}
        <main className="flex-1 flex flex-col overflow-y-auto custom-scrollbar relative bg-[#09090B]">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(124,58,237,0.08),transparent)] pointer-events-none" />
          <div className="max-w-[900px] mx-auto w-full flex-1 flex flex-col relative z-10 px-6 lg:px-12 py-12 pb-[120px]">
            {mainContent}
          </div>
        </main>

        {/* Right Sidebar - Hidden on mobile, shown on xl screens */}
        <aside className="w-[340px] border-l border-white/10 bg-[#111827] hidden xl:flex flex-col z-20">
          {rightSidebar}
        </aside>
      </div>
    </div>
  );
};
