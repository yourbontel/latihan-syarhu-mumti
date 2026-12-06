import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { isAnswered } from './quiz';

export default function QuestionNavigation({ session, saving, onNavigate }) {
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const answered = session.answers.filter((answer, index) => isAnswered(answer, session.questions[index])).length;
  const total = session.questions.length;

  // On mobile compact view, show 6 nearby question tiles centered around current index
  const compactStart = Math.max(0, Math.min(session.index - 2, total - 6));
  const compactEnd = Math.min(total, compactStart + 6);

  return (
    <nav className="question-navigation" aria-label="Navigasi soal">
      <div className="question-navigation-heading">
        <b>Pilih soal</b>
        <span>{answered} / {total} diperiksa</span>
        <button
          type="button"
          className="mobile-nav-toggle"
          onClick={() => setMobileExpanded((prev) => !prev)}
          aria-expanded={mobileExpanded}
        >
          {mobileExpanded ? <>Ringkas <ChevronUp size={14} /></> : <>Semua soal <ChevronDown size={14} /></>}
        </button>
      </div>

      <div className={`question-number-grid ${mobileExpanded ? '' : 'compact'}`}>
        {session.questions.map((question, index) => {
          const checked = isAnswered(session.answers[index], question);
          const selected = isAnswered(session.selections[index], question);
          const status = checked ? 'Sudah diperiksa' : selected ? 'Belum diperiksa' : 'Belum dijawab';
          const hiddenInCompact = !mobileExpanded && (index < compactStart || index >= compactEnd);

          return (
            <button
              key={question.id}
              type="button"
              className={`question-number ${checked ? 'answered' : selected ? 'pending' : ''} ${hiddenInCompact ? 'hide-compact' : ''}`}
              aria-label={`Soal ${index + 1}: ${status}`}
              aria-current={index === session.index ? 'step' : undefined}
              disabled={saving}
              onClick={() => onNavigate(index)}
            >
              {String(index + 1).padStart(2, '0')}
            </button>
          );
        })}
      </div>

      <div className={`question-navigation-legend ${mobileExpanded ? '' : 'hidden-mobile'}`}>
        <span><i className="legend-current" />Soal aktif</span>
        <span><i className="legend-answered" />Sudah diperiksa</span>
        <span><i className="legend-pending" />Belum diperiksa</span>
        <span><i />Belum dijawab</span>
      </div>
    </nav>
  );
}
