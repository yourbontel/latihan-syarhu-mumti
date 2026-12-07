export const isEssayQuestion = (question) => Boolean(question && typeof question === 'object' && question.type === 'essay');

export const isAnswered = (answer, question) => {
  if (isEssayQuestion(question)) {
    return typeof answer === 'string' && answer.trim().length > 0;
  }
  return Number.isInteger(answer);
};

export function restoreQuizSession(session) {
  const questions = session.questions || [];
  const currentQuestion = questions[session.index];
  const answers = questions.map((question, index) => {
    const raw = session.answers?.[index];
    return isAnswered(raw, question) ? raw : null;
  });
  if (session.submitted && isAnswered(session.selected, currentQuestion)) {
    answers[session.index] = isEssayQuestion(currentQuestion) ? session.selected.trim() : session.selected;
  }
  const selections = questions.map((question, index) => {
    const rawSelection = session.selections?.[index];
    if (isEssayQuestion(question)) {
      if (typeof rawSelection === 'string') return rawSelection;
      return typeof answers[index] === 'string' ? answers[index] : '';
    }
    return rawSelection !== undefined ? rawSelection : answers[index];
  });
  if (isEssayQuestion(currentQuestion)) {
    if (typeof session.selected === 'string') selections[session.index] = session.selected;
  } else if (isAnswered(session.selected, currentQuestion)) {
    selections[session.index] = session.selected;
  }
  const selected = selections[session.index] ?? (isEssayQuestion(currentQuestion) ? '' : null);
  return {
    ...session,
    answers,
    selections,
    selected,
    submitted: isAnswered(answers[session.index], currentQuestion),
    editing: false,
  };
}

export function selectQuizAnswer(session, value) {
  if (session.submitted) return session;
  const selections = [...session.selections];
  selections[session.index] = value;
  return { ...session, selections, selected: value };
}

export function submitQuizAnswer(session) {
  const question = session.questions[session.index];
  if (!isAnswered(session.selected, question) || session.submitted) return session;
  const submittedValue = isEssayQuestion(question) ? session.selected.trim() : session.selected;
  const answers = [...session.answers];
  answers[session.index] = submittedValue;
  const selections = [...session.selections];
  selections[session.index] = submittedValue;
  return { ...session, answers, selections, selected: submittedValue, submitted: true, editing: false };
}

export function reopenQuizAnswer(session) {
  if (!session || !session.submitted) return session;
  const question = session.questions[session.index];
  const existing = session.answers[session.index];
  if (!isAnswered(existing, question)) return session;
  const selections = [...session.selections];
  selections[session.index] = existing;
  return {
    ...session,
    selections,
    selected: existing,
    submitted: false,
    editing: true,
  };
}

export function cancelEditQuizAnswer(session) {
  if (!session || !session.editing) return session;
  const question = session.questions[session.index];
  const existing = session.answers[session.index];
  const selections = [...session.selections];
  selections[session.index] = existing ?? (isEssayQuestion(question) ? '' : null);
  return {
    ...session,
    selections,
    selected: selections[session.index],
    submitted: isAnswered(existing, question),
    editing: false,
  };
}

export function goToQuestion(session, index) {
  if (!Number.isInteger(index) || index < 0 || index >= session.questions.length) return session;
  let selections = session.selections;
  if (session.editing) {
    const prevQuestion = session.questions[session.index];
    selections = [...session.selections];
    selections[session.index] = session.answers[session.index] ?? (isEssayQuestion(prevQuestion) ? '' : null);
  }
  const question = session.questions[index];
  const selected = selections[index] ?? (isEssayQuestion(question) ? '' : null);
  return {
    ...session,
    selections,
    index,
    selected,
    submitted: isAnswered(session.answers[index], question),
    editing: false,
  };
}

export function nextUnansweredIndex(session) {
  for (let offset = 1; offset <= session.questions.length; offset += 1) {
    const index = (session.index + offset) % session.questions.length;
    if (!isAnswered(session.answers[index], session.questions[index])) return index;
  }
  return -1;
}

export function buildQuizResult({
  sectionId,
  topic,
  answers,
  questions,
  id = Date.now(),
  date = new Date().toISOString(),
  updatedAt,
}) {
  const mcqEntries = questions
    .map((question, index) => ({ question, index, answer: answers[index] }))
    .filter(({ question }) => !isEssayQuestion(question));
  const essayEntries = questions
    .map((question, index) => ({ question, index, answer: answers[index] }))
    .filter(({ question }) => isEssayQuestion(question));

  const mcqTotal = mcqEntries.length;
  const mcqCorrect = mcqEntries.filter(({ question, answer }) => answer === question.answer).length;
  const essayTotal = essayEntries.length;
  const essayCompleted = essayEntries.filter(({ question, answer }) => isAnswered(answer, question)).length;

  const wrongIds = mcqEntries
    .filter(({ question, answer }) => answer !== question.answer)
    .map(({ question }) => question.id);

  const items = questions.map((question, index) => {
    if (isEssayQuestion(question)) {
      return {
        id: question.id,
        type: 'essay',
        selected: typeof answers[index] === 'string' ? answers[index] : '',
        correct: null,
      };
    }
    return {
      id: question.id,
      type: question.type || 'mcq_text',
      selected: answers[index] ?? null,
      correct: answers[index] === question.answer,
    };
  });

  return {
    id,
    date,
    ...(updatedAt ? { updatedAt } : {}),
    section: sectionId,
    topic,
    correct: mcqCorrect,
    total: mcqTotal > 0 ? mcqTotal : questions.length,
    mcqTotal,
    essayTotal,
    essayCompleted,
    totalQuestions: questions.length,
    wrongIds,
    items,
  };
}

export function buildSessionFromResult(savedResult, questionPool, initialIndex = 0) {
  if (!savedResult || !Array.isArray(savedResult.items) || !savedResult.items.length) return null;
  const map = new Map((questionPool || []).map((q) => [q.id, q]));
  const matched = savedResult.items
    .map((item) => ({ item, question: map.get(item.id) }))
    .filter(({ question }) => Boolean(question));
  if (!matched.length) return null;

  const questions = matched.map(({ question }) => question);
  const answers = matched.map(({ item, question }) => {
    if (isEssayQuestion(question)) {
      return typeof item.selected === 'string' ? item.selected : '';
    }
    return Number.isInteger(item.selected) ? item.selected : null;
  });
  const safeIndex = Number.isInteger(initialIndex)
    ? Math.max(0, Math.min(initialIndex, questions.length - 1))
    : 0;

  return restoreQuizSession({
    sectionId: savedResult.section,
    topic: savedResult.topic,
    questions,
    answers,
    index: safeIndex,
    editingSessionId: savedResult.id,
    originalDate: savedResult.date,
    result: savedResult,
  });
}