import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Pause, PhoneCall, PhoneOff, Play, RotateCcw, Send } from 'lucide-react';
import { useHub } from '../context/HubContext';
import { TranscriptLine } from '../types/hub';

type ScenarioId = 'booking' | 'pricing' | 'urgent';

const SCENARIO_SCRIPTS: Record<ScenarioId, { label: string; lines: Omit<TranscriptLine, 'id'>[] }> = {
  booking: {
    label: 'New Appointment Booking',
    lines: [
      {
        speaker: 'Caller',
        timecode: '00:04',
        text: 'Hi, I am calling to see if you have any openings tomorrow morning.',
      },
      {
        speaker: 'AI Agent',
        timecode: '00:08',
        text: 'I would be happy to check tomorrow morning for you. We currently have 9:30 AM and 11:15 AM open. Which time works better?',
      },
      {
        speaker: 'Caller',
        timecode: '00:15',
        text: '11:15 AM is great. My name is Jordan Ellis.',
      },
      {
        speaker: 'AI Agent',
        timecode: '00:20',
        text: 'Got it, Jordan. Let me confirm your best callback number so we can text your calendar confirmation right after this call.',
      },
    ],
  },
  pricing: {
    label: 'Pricing & Coverage Question',
    lines: [
      {
        speaker: 'Caller',
        timecode: '00:03',
        text: 'Quick question before I schedule—do you provide an estimate up front?',
      },
      {
        speaker: 'AI Agent',
        timecode: '00:07',
        text: 'Yes, we share transparent pricing before any service begins and review all options with you first. Would you like me to reserve a consultation slot?',
      },
      {
        speaker: 'Caller',
        timecode: '00:14',
        text: 'Yes, let us look at Thursday afternoon.',
      },
      {
        speaker: 'AI Agent',
        timecode: '00:18',
        text: 'We have 2:00 PM or 4:00 PM on Thursday. I can lock either one in for you now.',
      },
    ],
  },
  urgent: {
    label: 'Urgent After-Hours Triage',
    lines: [
      {
        speaker: 'Caller',
        timecode: '00:03',
        text: 'Hello, I have an urgent issue today and need someone to look at it as soon as possible.',
      },
      {
        speaker: 'AI Agent',
        timecode: '00:07',
        text: 'I understand this is urgent. Let me flag your request for priority callback and grab your name and ZIP code so our on-call coordinator can reach you.',
      },
      {
        speaker: 'Caller',
        timecode: '00:14',
        text: 'My name is Sam Rivera and I am in 78704.',
      },
      {
        speaker: 'AI Agent',
        timecode: '00:19',
        text: 'Thank you, Sam. I have logged your priority ticket for 78704 and notified our on-call desk.',
      },
    ],
  },
};

function formatDuration(totalSeconds: number) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function CallSimulatorPage() {
  const { state, selectedAgentId, setSelectedAgentId } = useHub();

  const callingAgents = state.agents.filter((a) => a.type === 'calling');
  const activeAgent =
    callingAgents.find((a) => a.id === selectedAgentId) ??
    callingAgents[0] ??
    state.agents[0];
  const client = state.clients.find((c) => c.id === activeAgent?.clientId);

  const [scenario, setScenario] = useState<ScenarioId>('booking');
  const [callState, setCallState] = useState<'idle' | 'active' | 'paused' | 'ended'>('idle');
  const [muted, setMuted] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [scriptIndex, setScriptIndex] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [customCallerLine, setCustomCallerLine] = useState('');
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript]);

  useEffect(() => {
    if (callState !== 'active') return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [callState]);

  useEffect(() => {
    if (callState !== 'active') return;
    const lines = SCENARIO_SCRIPTS[scenario].lines;
    if (scriptIndex >= lines.length) return;

    const timeout = window.setTimeout(() => {
      const next = lines[scriptIndex];
      setTranscript((prev) => [
        ...prev,
        {
          id: `line-${Date.now()}-${scriptIndex}`,
          speaker: next.speaker,
          text: next.text,
          timecode: formatDuration(elapsedSeconds + 2),
        },
      ]);
      setScriptIndex((idx) => idx + 1);
    }, 1900);

    return () => window.clearTimeout(timeout);
  }, [callState, scriptIndex, scenario, elapsedSeconds]);

  const handleStartCall = () => {
    if (!activeAgent) return;
    setElapsedSeconds(0);
    setScriptIndex(0);
    setCallState('active');
    setTranscript([
      {
        id: `greeting-${Date.now()}`,
        speaker: 'AI Agent',
        timecode: '00:01',
        text: activeAgent.greetingMessage,
      },
    ]);
  };

  const handleReset = () => {
    setCallState('idle');
    setElapsedSeconds(0);
    setScriptIndex(0);
    setTranscript([]);
  };

  const handleInjectCallerLine = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customCallerLine.trim();
    if (!trimmed || !activeAgent) return;

    if (callState === 'idle' || callState === 'ended') {
      setCallState('active');
    }

    const currentStamp = formatDuration(elapsedSeconds + 1);
    setTranscript((prev) => [
      ...prev,
      {
        id: `caller-custom-${Date.now()}`,
        speaker: 'Caller',
        timecode: currentStamp,
        text: trimmed,
      },
    ]);
    setCustomCallerLine('');

    window.setTimeout(() => {
      setTranscript((prev) => [
        ...prev,
        {
          id: `agent-reply-${Date.now()}`,
          speaker: 'AI Agent',
          timecode: formatDuration(elapsedSeconds + 3),
          text: `Understood. At ${client?.businessName ?? 'our office'}, I can help with "${trimmed}". We cover ${activeAgent.businessHours} and can confirm your slot via ${activeAgent.bookingUrl}.`,
        },
      ]);
    }, 550);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight">
            Test Call Simulation
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Simulate an inbound customer call with a live streaming transcript (Phase 1 demo mode).
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label htmlFor="call-agent-select" className="text-xs font-medium text-slate-600">
            Voice Agent:
          </label>
          <select
            id="call-agent-select"
            value={activeAgent?.id ?? ''}
            onChange={(e) => {
              setSelectedAgentId(e.target.value);
              handleReset();
            }}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            {state.agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.type === 'calling' ? 'Voice' : 'Chat'})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Call Console Card */}
        <div className="lg:col-span-5 bg-slate-950 text-white rounded-xl p-6 sm:p-8 flex flex-col justify-between border border-slate-800">
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-blue-300">
                  {client?.businessName ?? 'Demo Business'}
                </p>
                <h2 className="font-display text-xl font-bold mt-1">{activeAgent?.name}</h2>
                <p className="text-xs text-slate-400 mt-0.5">{activeAgent?.voiceOrPersona}</p>
              </div>
              <div className="text-right">
                <p className="font-mono text-2xl font-semibold tabular-nums">
                  {formatDuration(elapsedSeconds)}
                </p>
                <p className="text-xs text-slate-400 capitalize">{callState}</p>
              </div>
            </div>

            {/* Audio Level Bars */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex items-center justify-center gap-1.5 h-24">
              {[18, 32, 46, 26, 52, 38, 22, 44, 30, 50, 28, 36].map((h, idx) => (
                <span
                  key={idx}
                  className="w-1.5 rounded-full bg-blue-500 transition-all duration-300"
                  style={{
                    height:
                      callState === 'active'
                        ? `${Math.max(12, ((h + elapsedSeconds * 11 + idx * 7) % 52) + 10)}px`
                        : '10px',
                    opacity: callState === 'active' ? 0.95 : 0.35,
                  }}
                />
              ))}
            </div>

            <div>
              <label htmlFor="call-scenario" className="block text-xs font-medium text-slate-300 mb-2">
                Simulation Scenario
              </label>
              <select
                id="call-scenario"
                value={scenario}
                onChange={(e) => {
                  setScenario(e.target.value as ScenarioId);
                  handleReset();
                }}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-900 border border-slate-700 text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {(Object.keys(SCENARIO_SCRIPTS) as ScenarioId[]).map((key) => (
                  <option key={key} value={key}>
                    {SCENARIO_SCRIPTS[key].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="pt-6 mt-6 border-t border-slate-800 flex flex-wrap items-center gap-3">
            {callState === 'idle' || callState === 'ended' ? (
              <button
                type="button"
                onClick={handleStartCall}
                className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors whitespace-nowrap"
              >
                <PhoneCall className="w-4 h-4" />
                {callState === 'ended' ? 'Run New Test Call' : 'Start Test Call'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setCallState(callState === 'active' ? 'paused' : 'active')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-slate-800 hover:bg-slate-700 text-white rounded-lg"
                >
                  {callState === 'active' ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  {callState === 'active' ? 'Pause' : 'Resume'}
                </button>
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-slate-800 hover:bg-slate-700 text-white rounded-lg"
                >
                  {muted ? <MicOff className="w-4 h-4 text-amber-400" /> : <Mic className="w-4 h-4" />}
                  {muted ? 'Muted' : 'Mic On'}
                </button>
                <button
                  type="button"
                  onClick={() => setCallState('ended')}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold bg-red-600 hover:bg-red-500 text-white rounded-lg"
                >
                  <PhoneOff className="w-4 h-4" />
                  End Call
                </button>
              </>
            )}
          </div>
        </div>

        {/* Live Transcript Panel */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl flex flex-col h-[520px] overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-950">
                Live Call Transcript
              </h2>
              <p className="text-xs text-slate-500">
                Speaker turns stream automatically or when you test a custom caller question below.
              </p>
            </div>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-slate-50">
            {transcript.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6">
                <p className="text-sm font-medium text-slate-800 mb-1">
                  Ready to simulate an inbound call
                </p>
                <p className="text-xs text-slate-500 max-w-sm">
                  Click "Start Test Call" on the left to hear how {activeAgent?.name} greets callers and books appointments, or type a caller message below.
                </p>
              </div>
            ) : (
              transcript.map((line) => (
                <div
                  key={line.id}
                  className={`p-4 rounded-xl border ${
                    line.speaker === 'AI Agent'
                      ? 'bg-white border-slate-200'
                      : 'bg-blue-50/70 border-blue-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span
                      className={`text-xs font-semibold ${
                        line.speaker === 'AI Agent' ? 'text-blue-800' : 'text-slate-800'
                      }`}
                    >
                      {line.speaker}
                    </span>
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      {line.timecode}
                    </span>
                  </div>
                  <p className="text-sm text-slate-900 leading-relaxed">{line.text}</p>
                </div>
              ))
            )}
            <div ref={transcriptEndRef} />
          </div>

          <form
            onSubmit={handleInjectCallerLine}
            className="p-4 bg-white border-t border-slate-200 flex items-center gap-2.5 shrink-0"
          >
            <input
              type="text"
              value={customCallerLine}
              onChange={(e) => setCustomCallerLine(e.target.value)}
              placeholder="Simulate a caller question (e.g. Do you accept walk-ins today?)"
              className="flex-1 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg shrink-0"
            >
              <Send className="w-4 h-4" />
              Speak
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
