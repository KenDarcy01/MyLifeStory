// Ids are saved with people's stories, so never change or reuse one.
export const QUESTIONS = [
  ['home-smell', 'Growing up', 'What did your childhood home smell like?'],
  ['first-memory', 'Growing up', 'What is the very first thing you remember?'],
  ['played', 'Growing up', 'Where did you play, and who with?'],
  ['parents', 'Growing up', 'What were your parents like when you were small?'],
  ['teacher', 'Growing up', 'Which teacher do you still think about?'],
  ['first-wage', 'Work', 'What was your first wage, and where did it go?'],
  ['best-job', 'Work', 'Which job taught you the most?'],
  ['left-home', 'Work', 'What was it like to leave home?'],
  ['met', 'Love and friends', 'How did you meet someone you loved?'],
  ['laugh', 'Love and friends', 'Who made you laugh the most?'],
  ['old-friend', 'Love and friends', 'Which friend has known you the longest?'],
  ['family-table', 'Family', 'Who sat around your table on a Sunday?'],
  ['family-saying', 'Family', 'What did your family always say?'],
  ['trip', 'Adventures', 'Which journey do you remember best?'],
  ['brave', 'Adventures', 'When were you braver than you expected?'],
  ['live-again', 'Looking back', 'Which day would you live again?'],
  ['proud', 'Looking back', 'What are you proudest of?'],
  ['advice', 'Looking back', 'What would you tell yourself at twenty?'],
].map(([id, chapter, text]) => ({ id, chapter, text }));

export const OWN_CHAPTER = 'My own stories';
export const CHAPTERS = [...new Set(QUESTIONS.map((q) => q.chapter)), OWN_CHAPTER];
