import React, { useState } from 'react';
import { Compass, Send, ShieldCheck, TrendingUp } from 'lucide-react';
import { DemoBanner } from '../components/shared/DemoBanner';
import { Button } from '../components/ui/Button';
import { generateSimulatedAdvisorReply } from '../domain/advisorEngine';
import { formatINR } from '../domain/formatters';
import { useFinanceStore } from '../store/useFinanceStore';

interface ChatMessage {
  id: string;
  role: 'user' | 'advisor';
  text: string;
}

const SAMPLE_QUESTIONS = [
  'How much can I spend per day?',
  'Can I afford ₹1,000 this weekend?',
  'How is my Food budget looking?',
];

export function AdvisorPage() {
  const { state, advisorReport, dashboardMetrics } = useFinanceStore();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');

  const openingMessage: ChatMessage = {
    id: 'msg_init',
    role: 'advisor',
    text: advisorReport.hasData
      ? `Rule-based advisor ready (no ML model). Based on your live ledger (${formatINR(dashboardMetrics.monthlyExpenditure)} spent of ${formatINR(dashboardMetrics.monthlyIncome)} income${dashboardMetrics.savingsReserve > 0 ? `, ${formatINR(dashboardMetrics.savingsReserve)} planned savings reserve` : ''}), your projected cycle-end spend is ${formatINR(advisorReport.projectedMonthEndSpend)}.`
      : 'Rule-based advisor ready (no ML model). Your ledger is currently empty—add income and expenses to see live pace calculations and ask questions.',
  };
  const visibleMessages = [openingMessage, ...messages];

  const sendQuestion = (question: string) => {
    const trimmed = question.trim();
    if (!trimmed) return;

    const userMsg: ChatMessage = {
      id: `u_${crypto.randomUUID()}`,
      role: 'user',
      text: trimmed,
    };
    const replyMsg: ChatMessage = {
      id: `a_${crypto.randomUUID()}`,
      role: 'advisor',
      text: generateSimulatedAdvisorReply(trimmed, state),
    };

    setMessages((prev) => [...prev, userMsg, replyMsg]);
    setDraft('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendQuestion(draft);
  };

  return (
    <div className="space-y-6">
      <DemoBanner
        label="Rule-based frontend calculations (No ML model)"
        detail="All balances and forecasts come from deterministic arithmetic on your own transactions. Chat responses use rule-based templates grounded in your live totals."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        {/* Left: Deterministic Forecast & Patterns */}
        <div className="lg:col-span-7 space-y-6">
          <section className="border-y border-[var(--border-strong)] py-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
                Month-end deterministic forecast
              </h2>
              <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
                <ShieldCheck
                  className={`w-3.5 h-3.5 ${
                    advisorReport.overrunProbabilityPct === null
                      ? 'text-[var(--text-muted)]'
                      : 'text-[var(--positive)]'
                  }`}
                  strokeWidth={1.5}
                />
                {advisorReport.confidenceLabel}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <div className="text-[12px] text-[var(--text-muted)]">
                  Budget overrun risk
                </div>
                <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="font-mono-tabular text-[26px] font-medium text-[var(--text-primary)]">
                    {advisorReport.overrunProbabilityPct === null
                      ? 'Insufficient history'
                      : `${advisorReport.overrunProbabilityPct}%`}
                  </span>
                  <span className="rounded-[5px] px-2 py-0.5 text-[11px] font-medium bg-[var(--bg-raised)] text-[var(--text-secondary)]">
                    {advisorReport.overrunProbabilityPct === null ? 'No data' : advisorReport.riskLevel}
                  </span>
                </div>
              </div>

              <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <div className="text-[12px] text-[var(--text-muted)]">
                  Projected month-end expenditure
                </div>
                <div className="mt-1.5 font-mono-tabular text-[26px] font-medium text-[var(--text-primary)]">
                  {formatINR(advisorReport.projectedMonthEndSpend)}
                </div>
              </div>

              <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <div className="text-[12px] text-[var(--text-muted)]">
                  Projected remaining balance
                </div>
                <div
                  className="mt-1.5 font-mono-tabular text-[26px] font-medium"
                  style={{
                    color:
                      advisorReport.projectedRemainingBalance < 0
                        ? 'var(--negative)'
                        : 'var(--positive)',
                  }}
                >
                  {formatINR(advisorReport.projectedRemainingBalance)}
                </div>
              </div>

              <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <div className="text-[12px] text-[var(--text-muted)]">
                  Recommended daily cap (with 10% buffer)
                </div>
                <div className="mt-1.5 font-mono-tabular text-[26px] font-medium text-[var(--accent)]">
                  {formatINR(advisorReport.dailyRecommendation)}
                </div>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-[var(--border-hairline)]">
              <h3 className="text-[13px] font-medium text-[var(--text-primary)] mb-2">
                Contributing mathematical factors
              </h3>
              <ul className="space-y-1.5 text-[13px] text-[var(--text-secondary)]">
                {advisorReport.contributingFactors.map((factor, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-2 h-1 w-1 rounded-full bg-[var(--accent)] shrink-0" />
                    <span>{factor}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {advisorReport.unusualPatterns.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-[var(--border-strong)]">
                <TrendingUp className="w-4 h-4 text-[var(--accent)]" strokeWidth={1.5} />
                <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                  Notable expenditure patterns
                </h2>
              </div>

              <div className="divide-y divide-[var(--border-hairline)]">
                {advisorReport.unusualPatterns.map((pat, idx) => (
                  <div key={idx} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[14px] font-medium text-[var(--text-primary)]">
                        {pat.title}
                      </span>
                      <span className="font-mono-tabular text-[12px] text-[var(--warning)]">
                        {pat.impact}
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                      {pat.detail}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {advisorReport.suggestions.length > 0 && (
            <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)]">
              <h2 className="text-[15px] font-medium text-[var(--text-primary)] mb-3">
                Recommended actions
              </h2>
              <div className="divide-y divide-[var(--border-hairline)]">
                {advisorReport.suggestions.map((sug, idx) => (
                  <div key={idx} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[14px] font-medium text-[var(--text-primary)]">
                        {sug.title}
                      </span>
                      {sug.estimatedMonthlySaving > 0 && (
                        <span className="font-mono-tabular text-[12px] font-medium text-[var(--positive)]">
                          Est. saves {formatINR(sug.estimatedMonthlySaving)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                      {sug.action}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Right: Conversational Advisor */}
        <section className="lg:col-span-5 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] flex flex-col overflow-hidden lg:sticky lg:top-[84px]">
          <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Compass className="w-4 h-4 text-[var(--accent)]" strokeWidth={1.5} />
              <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                Ask MoneyManga Advisor
              </h2>
            </div>
            <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
              Rule-based
            </span>
          </div>

          <div className="p-4 space-y-3 max-h-[420px] overflow-y-auto bg-[var(--bg-canvas)]/45">
            {visibleMessages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-[10px] px-3.5 py-2.5 text-[13px] leading-relaxed ${
                  msg.role === 'user'
                    ? 'ml-8 bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                    : 'mr-4 border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                }`}
              >
                {msg.text}
              </div>
            ))}
          </div>

          <div className="p-4 border-t border-[var(--border-hairline)] space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => sendQuestion(q)}
                  className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/60 px-2.5 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-raised)] transition-colors cursor-pointer text-left"
                >
                  {q}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Ask about your budget or upcoming spend"
                aria-label="Ask MoneyManga Advisor"
                className="flex-1 h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
              <Button
                type="submit"
                variant="primary"
                size="md"
                aria-label="Send message"
                disabled={!draft.trim()}
              >
                <Send className="w-4 h-4" strokeWidth={1.5} />
              </Button>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
