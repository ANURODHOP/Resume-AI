'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { AntiCheatProvider, useAntiCheat } from '@/components/ui/AntiCheatProvider';
import { InterviewCamera } from '@/components/ui/InterviewCamera';
import {
  generateInterviewQuestions,
  createInterviewSession,
  submitInterviewSession,
  getInterviewReport,
  InterviewState,
  ViolationType,
  type InterviewQuestion,
  type ResumeAsset,
  listResumes,
} from '@/lib/api';
import { Spinner } from '@/components/ui/Spinner';

import { InterviewHeader } from '@/components/interview/InterviewHeader';
import { QuestionCard } from '@/components/interview/QuestionCard';
import { AnswerEditor } from '@/components/interview/AnswerEditor';
import { InterviewFooter } from '@/components/interview/InterviewFooter';
import { InterviewLayout } from '@/components/interview/InterviewLayout';
import { QuestionNavigator } from '@/components/interview/QuestionNavigator';
import { RightPanel } from '@/components/interview/RightPanel';

const INTERVIEW_AUTOSAVE_KEY = 'resonance_ai_interview_autosave';

type AutosaveData = {
  sessionId: string;
  questions: InterviewQuestion[];
  answers: string[];
  markedForReview: boolean[];
  currentIdx: number;
  savedAt: number;
};

const AUTOSAVE_MAX_AGE_MS = 4 * 60 * 60 * 1000;

function InterviewApp() {
  const router = useRouter();

  const [state, setState] = useState<InterviewState>(InterviewState.PRE_SETUP);
  const [resumes, setResumes] = useState<ResumeAsset[]>([]);
  const [selectedResumeId, setSelectedResumeId] = useState('');
  const [difficulty, setDifficulty] = useState('Medium');
  const [type, setType] = useState('Mixed');
  const [count, setCount] = useState(5);

  const [isGenerating, setIsGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  
  const [sessionId, setSessionId] = useState('');
  const [questions, setQuestions] = useState<InterviewQuestion[]>([]);
  const [answers, setAnswers] = useState<string[]>([]);
  const [markedForReview, setMarkedForReview] = useState<boolean[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  
  const [timeSpent, setTimeSpent] = useState<number[]>([]);
  const [wordCounts, setWordCounts] = useState<number[]>([]);
  const [firstKeyStrokes, setFirstKeyStrokes] = useState<number[]>([]);
  const [questionStartTime, setQuestionStartTime] = useState(0);
  const [interviewStartTime, setInterviewStartTime] = useState(0);
  const [isSaving, setIsSaving] = useState(false);

  const { violations, addViolation } = useAntiCheat();
  const selectedResumeName = resumes.find(r => r.id === selectedResumeId)?.file_name ?? 'Resume';

  useEffect(() => {
    listResumes()
      .then(res => {
        setResumes(res.resumes);
        const primary = res.resumes.find(r => r.is_primary);
        if (primary) setSelectedResumeId(primary.id);
        else if (res.resumes.length > 0) setSelectedResumeId(res.resumes[0]!.id);
      })
      .catch(err => console.error('Failed to load resumes', err));
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem(INTERVIEW_AUTOSAVE_KEY);
    if (!saved) return;

    try {
      const data = JSON.parse(saved) as Partial<AutosaveData>;
      if (!data.savedAt || Date.now() - data.savedAt > AUTOSAVE_MAX_AGE_MS) {
        localStorage.removeItem(INTERVIEW_AUTOSAVE_KEY);
        return;
      }
      if (!data.sessionId || !Array.isArray(data.questions) || data.questions.length === 0) {
        localStorage.removeItem(INTERVIEW_AUTOSAVE_KEY);
        return;
      }

      getInterviewReport(data.sessionId)
        .then(reportOrStatus => {
          if ('status' in reportOrStatus && reportOrStatus.status === 'completed') {
            localStorage.removeItem(INTERVIEW_AUTOSAVE_KEY);
            return;
          }
          if ('status' in reportOrStatus && reportOrStatus.status === 'active') {
            setSessionId(data.sessionId!);
            setQuestions(data.questions!);
            setAnswers(data.answers ?? new Array(data.questions!.length).fill(''));
            setMarkedForReview(data.markedForReview ?? new Array(data.questions!.length).fill(false));
            setCurrentIdx(data.currentIdx ?? 0);
            
            // Re-initialize metrics
            setTimeSpent(new Array(data.questions!.length).fill(0));
            setWordCounts(new Array(data.questions!.length).fill(0));
            setFirstKeyStrokes(new Array(data.questions!.length).fill(0));
            
            setState(InterviewState.ACTIVE_INTERVIEW);
            setInterviewStartTime(Date.now());
            setQuestionStartTime(Date.now());
          }
        })
        .catch(() => {
          localStorage.removeItem(INTERVIEW_AUTOSAVE_KEY);
        });
    } catch (e) {
      console.error('Failed to parse autosave', e);
      localStorage.removeItem(INTERVIEW_AUTOSAVE_KEY);
    }
  }, []);

  useEffect(() => {
    if (state === InterviewState.ACTIVE_INTERVIEW && sessionId) {
      setIsSaving(true);
      const timeout = setTimeout(() => {
        const save: AutosaveData = {
          sessionId,
          questions,
          answers,
          markedForReview,
          currentIdx,
          savedAt: Date.now(),
        };
        localStorage.setItem(INTERVIEW_AUTOSAVE_KEY, JSON.stringify(save));
        setIsSaving(false);
      }, 1000);
      return () => clearTimeout(timeout);
    }
  }, [state, sessionId, questions, answers, markedForReview, currentIdx]);

  const handleStart = async () => {
    if (!selectedResumeId) return;
    setGenerationError(null);

    if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }

    setState(InterviewState.SYSTEM_CHECK);
    setIsGenerating(true);

    try {
      const { questions: generated } = await generateInterviewQuestions({
        resumeId: selectedResumeId,
        difficulty,
        type,
        count,
      });

      const { sessionId: newSessionId } = await createInterviewSession({
        resumeId: selectedResumeId,
        questions: generated,
      });

      setQuestions(generated);
      setSessionId(newSessionId);
      setAnswers(new Array(generated.length).fill(''));
      setMarkedForReview(new Array(generated.length).fill(false));
      setTimeSpent(new Array(generated.length).fill(0));
      setWordCounts(new Array(generated.length).fill(0));
      setFirstKeyStrokes(new Array(generated.length).fill(0));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      console.error('Interview initialization failed:', e);
      setGenerationError(msg);
      setState(InterviewState.PRE_SETUP);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleBeginInterview = () => {
    const now = Date.now();
    setState(InterviewState.ACTIVE_INTERVIEW);
    setInterviewStartTime(now);
    setQuestionStartTime(now);
  };

  const recordCurrentMetrics = useCallback(() => {
    const duration = Math.floor((Date.now() - questionStartTime) / 1000);
    setTimeSpent(prev => {
      const next = [...prev];
      next[currentIdx] = (next[currentIdx] || 0) + duration;
      return next;
    });

    setWordCounts(prev => {
      const next = [...prev];
      next[currentIdx] = (answers[currentIdx] || '').trim().split(/\s+/).filter(Boolean).length;
      return next;
    });
  }, [currentIdx, questionStartTime, answers]);

  const handleJump = (targetIdx: number) => {
    if (targetIdx === currentIdx) return;
    recordCurrentMetrics();
    setCurrentIdx(targetIdx);
    setQuestionStartTime(Date.now());
  };

  const handleNext = () => {
    if (currentIdx < questions.length - 1) {
      handleJump(currentIdx + 1);
    }
  };

  const handlePrev = () => {
    if (currentIdx > 0) {
      handleJump(currentIdx - 1);
    }
  };

  const handleToggleMark = () => {
    setMarkedForReview(prev => {
      const next = [...prev];
      next[currentIdx] = !next[currentIdx];
      return next;
    });
  };

  const handleAnswerChange = (val: string) => {
    if (val.length > 0 && firstKeyStrokes[currentIdx] === 0) {
      setFirstKeyStrokes(prev => {
        const next = [...prev];
        next[currentIdx] = Math.floor((Date.now() - questionStartTime) / 1000);
        return next;
      });
    }
    setAnswers(prev => {
      const next = [...prev];
      next[currentIdx] = val;
      return next;
    });
  };

  const submitInterview = useCallback(async () => {
    // Confirm submission if there are unanswered questions
    const unanswered = answers.filter(a => !a.trim()).length;
    if (unanswered > 0) {
      if (!confirm(`You have ${unanswered} unanswered question(s). Are you sure you want to submit?`)) {
        return;
      }
    }

    recordCurrentMetrics();
    setState(InterviewState.SUBMITTING);
    localStorage.removeItem(INTERVIEW_AUTOSAVE_KEY);

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }

      const payloadAnswers = answers.map((text, i) => ({
        questionId: questions[i]!.id,
        text,
      }));

      const totalDuration = Math.floor((Date.now() - interviewStartTime) / 1000);

      await submitInterviewSession(sessionId, {
        answers: payloadAnswers,
        metrics: {
          timeSpentPerQuestion: timeSpent,
          wordCounts: wordCounts,
          firstKeyStrokes,
          totalDurationSeconds: totalDuration,
        },
        violations,
        durationSeconds: totalDuration,
      });

      router.push(`/interview/report/${sessionId}`);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Submission failed';
      console.error('Interview submission failed:', e);
      alert(`Failed to submit interview: ${msg}. Your answers are saved — please try again.`);
      setState(InterviewState.ACTIVE_INTERVIEW);
    }
  }, [answers, questions, sessionId, interviewStartTime, firstKeyStrokes, violations, router, recordCurrentMetrics, timeSpent, wordCounts]);

  // ── Pre-setup UI ──────────────────────────────────────────────────────────────
  if (state === InterviewState.PRE_SETUP) {
    return (
      <div className="min-h-[calc(100vh-80px)] flex items-center justify-center py-12 px-6 animate-fade-in">
        <div className="max-w-6xl w-full grid grid-cols-1 lg:grid-cols-2 gap-16 items-center">
          
          <div className="space-y-8">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-accent-subtle border border-accent-border text-accent-electric text-xs font-semibold tracking-wide uppercase mb-6">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
                Immersive Experience
              </div>
              <h1 className="text-5xl lg:text-6xl font-extrabold leading-[1.1] tracking-tight">
                Master the interview.<br/>
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-accent-electric to-teal-soft">Secure the offer.</span>
              </h1>
              <p className="text-text-secondary text-lg leading-relaxed max-w-lg mt-6">
                Step into a hyper-realistic, AI-proctored environment calibrated exactly to your resume. Receive elite-level feedback designed for high-growth tech roles.
              </p>
            </div>
            
            <div className="grid grid-cols-2 gap-6 pt-4">
              <div className="space-y-2">
                <div className="w-10 h-10 rounded-xl bg-bg-elevated border border-border flex items-center justify-center text-teal-soft shadow-sm">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></svg>
                </div>
                <h4 className="font-bold text-white">Dynamic Generation</h4>
                <p className="text-sm text-text-muted">Questions built in real-time from your actual experience.</p>
              </div>
              <div className="space-y-2">
                <div className="w-10 h-10 rounded-xl bg-bg-elevated border border-border flex items-center justify-center text-error shadow-sm">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M2 12h3M19 12h3M12 2v3M12 19v3M21.2 21.2l-2.1-2.1M4.9 4.9l-2.1-2.1M21.2 2.8l-2.1 2.1M4.9 19.1l-2.1 2.1"/></svg>
                </div>
                <h4 className="font-bold text-white">Strict Proctoring</h4>
                <p className="text-sm text-text-muted">Monitors tab switches and camera presence for realism.</p>
              </div>
            </div>
          </div>

          <div className="glass-card p-8 lg:p-10 relative overflow-hidden rounded-3xl border border-white/10 shadow-2xl">
            <div className="absolute top-0 right-0 w-80 h-80 bg-accent-primary opacity-[0.04] blur-3xl rounded-full translate-x-1/2 -translate-y-1/2" />
            
            <h2 className="text-2xl font-bold mb-8 text-white">Configure Session</h2>
            
            {generationError && (
              <div className="bg-error/10 border border-error/20 text-error text-sm rounded-xl p-4 mb-8 flex items-start gap-3">
                <svg className="flex-shrink-0 mt-0.5" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                <div>
                  <strong>Setup failed:</strong> {generationError}
                  <span className="text-xs opacity-80 block mt-1">Check that your resume has been fully parsed and try again.</span>
                </div>
              </div>
            )}

            <div className="space-y-6 relative z-10">
              <div className="space-y-2">
                <label className="text-xs font-bold text-text-muted uppercase tracking-widest">Target Resume</label>
                <div className="relative">
                  <select
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-white appearance-none focus:outline-none focus:border-accent-primary transition-colors hover:border-white/20"
                    value={selectedResumeId}
                    onChange={e => setSelectedResumeId(e.target.value)}
                  >
                    {resumes.length === 0 && <option value="">No resumes found — upload one first</option>}
                    {resumes.map(r => (
                      <option key={r.id} value={r.id}>{r.file_name} {r.is_primary ? '(Primary)' : ''}</option>
                    ))}
                  </select>
                  <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-text-muted">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 9 12 15 18 9"/></svg>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-5">
                <div className="space-y-2">
                  <label className="text-xs font-bold text-text-muted uppercase tracking-widest">Mode</label>
                  <div className="relative">
                    <select 
                      className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-white appearance-none focus:outline-none focus:border-accent-primary transition-colors hover:border-white/20"
                      value={type} onChange={e => setType(e.target.value)}
                    >
                      <option value="Mixed">Mixed</option>
                      <option value="Behavioral">Behavioral</option>
                      <option value="Technical">Technical</option>
                      <option value="System Design">System Design</option>
                      <option value="Coding">Coding</option>
                    </select>
                    <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-text-muted">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 9 12 15 18 9"/></svg>
                    </div>
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-bold text-text-muted uppercase tracking-widest">Difficulty</label>
                  <div className="relative">
                    <select 
                      className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-white appearance-none focus:outline-none focus:border-accent-primary transition-colors hover:border-white/20"
                      value={difficulty} onChange={e => setDifficulty(e.target.value)}
                    >
                      <option value="Easy">Easy</option>
                      <option value="Medium">Medium</option>
                      <option value="Hard">Hard</option>
                    </select>
                    <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-text-muted">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 9 12 15 18 9"/></svg>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-bold text-text-muted uppercase tracking-widest">Length</label>
                <div className="relative">
                  <select 
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-white appearance-none focus:outline-none focus:border-accent-primary transition-colors hover:border-white/20"
                    value={count} onChange={e => setCount(Number(e.target.value))}
                  >
                    <option value={3}>Short (3 Questions, ~15 mins)</option>
                    <option value={5}>Standard (5 Questions, ~30 mins)</option>
                    <option value={10}>Extensive (10 Questions, ~60 mins)</option>
                  </select>
                  <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-text-muted">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 9 12 15 18 9"/></svg>
                  </div>
                </div>
              </div>

              <div className="pt-4">
                <button
                  className="btn btn-primary w-full h-14 text-lg rounded-xl shadow-[0_0_30px_rgba(109,40,217,0.25)] hover:shadow-[0_0_40px_rgba(109,40,217,0.4)] transition-all"
                  onClick={handleStart}
                  disabled={!selectedResumeId || resumes.length === 0 || isGenerating}
                >
                  {isGenerating ? <><Spinner size={20} /> Initializing Environment...</> : 'Launch Interview'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── System Check UI ───────────────────────────────────────────────────────────
  if (state === InterviewState.SYSTEM_CHECK) {
    return (
      <div className="fixed inset-0 z-modal bg-[#030308] flex flex-col items-center justify-center p-6 animate-fade-in">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-accent-primary/10 via-transparent to-transparent opacity-50 pointer-events-none" />
        
        <div className="relative z-10 flex flex-col items-center max-w-2xl w-full text-center">
          <div className="w-20 h-20 rounded-3xl bg-black border border-white/10 flex items-center justify-center mb-8 shadow-glow">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--color-accent-electric)" strokeWidth="2"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><path d="M12 18v-6"/><path d="M8 15h8"/></svg>
          </div>
          
          <h2 className="text-4xl font-extrabold mb-4 text-white tracking-tight">System Verification</h2>
          <p className="text-text-secondary mb-12 text-xl max-w-md">
            {isGenerating ? 'AI is analyzing your resume and crafting tailored questions...' : 'Camera and proctoring systems are online.'}
          </p>

          <div className="w-full aspect-video rounded-2xl overflow-hidden border border-white/10 bg-black shadow-2xl mb-12 relative max-w-xl mx-auto">
            <InterviewCamera />
            {isGenerating && (
              <div className="absolute inset-0 bg-black/60 backdrop-blur-md flex flex-col items-center justify-center z-10">
                <Spinner size={40} />
                <span className="text-sm text-white mt-6 font-bold tracking-widest uppercase">Generating Assessment</span>
              </div>
            )}
          </div>

          <button
            className={`btn btn-primary h-16 px-12 text-xl w-full max-w-sm rounded-2xl transition-all duration-500 ${isGenerating ? 'opacity-50 scale-95' : 'shadow-[0_0_40px_rgba(109,40,217,0.4)] hover:scale-105'}`}
            onClick={handleBeginInterview}
            disabled={isGenerating}
          >
            {isGenerating ? 'Please Wait...' : 'Enter Session'}
          </button>
        </div>
      </div>
    );
  }

  // ── Active Interview UI ────────────────────────────────────────────────────────
  if (state === InterviewState.ACTIVE_INTERVIEW || state === InterviewState.SUBMITTING) {
    const q = questions[currentIdx];
    if (!q) return null;

    const questionStatuses = questions.map((qItem, idx) => ({
      id: qItem.id,
      isAnswered: answers[idx].trim().length > 0,
      isMarkedForReview: markedForReview[idx],
      isSkipped: false, // We could calculate this if needed
    }));

    const answeredCount = answers.filter(a => a.trim().length > 0).length;

    return (
      <InterviewLayout
        header={
          <InterviewHeader 
            currentIdx={currentIdx}
            total={questions.length}
            resumeName={selectedResumeName}
            interviewStartTime={interviewStartTime}
            isSubmitting={state === InterviewState.SUBMITTING}
          />
        }
        leftSidebar={
          <QuestionNavigator
            questions={questionStatuses}
            currentIndex={currentIdx}
            onJump={handleJump}
          />
        }
        mainContent={
          <>
            <div className="mb-8">
              <QuestionCard 
                question={q}
                index={currentIdx}
                total={questions.length}
              />
            </div>

            <div className="flex-1 flex flex-col mb-16">
              <AnswerEditor 
                value={answers[currentIdx] || ''}
                onChange={handleAnswerChange}
                onCopy={e => {
                  e.preventDefault();
                  addViolation(ViolationType.COPY_ATTEMPT, 'low');
                }}
                onPaste={e => {
                  e.preventDefault();
                  addViolation(ViolationType.PASTE_ATTEMPT, 'medium');
                }}
                onCut={e => {
                  e.preventDefault();
                  addViolation(ViolationType.CUT_ATTEMPT, 'low');
                }}
                isSaving={isSaving}
              />
            </div>

            <InterviewFooter 
              currentIdx={currentIdx}
              total={questions.length}
              isMarked={markedForReview[currentIdx] || false}
              onPrev={handlePrev}
              onNext={handleNext}
              onToggleMark={handleToggleMark}
              onSubmit={submitInterview}
            />
          </>
        }
        rightSidebar={
          <RightPanel
            violations={violations}
            totalQuestions={questions.length}
            answeredCount={answeredCount}
          />
        }
      />
    );
  }

  return null;
}

export default function Page() {
  return (
    <AntiCheatProvider>
      <InterviewApp />
    </AntiCheatProvider>
  );
}
