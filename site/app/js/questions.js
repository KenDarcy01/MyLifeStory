// Ids are saved with people's stories, so never change or reuse one.
export const QUESTIONS = [
  ['born', 'Growing up', 'When and where were you born?'],
  ['birth-story', 'Growing up', 'What story, if any, were you told about your birth?'],
  ['siblings', 'Growing up', 'Had you any brothers or sisters, and what are their names?'],
  ['family-place', 'Growing up', 'Where did you come in the family?'],
  ['home-smell', 'Growing up', 'What did your childhood home smell like?'],
  ['first-memory', 'Growing up', 'What is the very first thing you remember?'],
  ['played', 'Growing up', 'Where did you play, and who with?'],
  ['parents', 'Growing up', 'What were your parents like when you were small?'],
  ['school-start', 'School days', 'At what age did you start school?'],
  ['school-name', 'School days', 'What was the name of your school?'],
  ['school-describe', 'School days', 'Can you describe your school?'],
  ['class-size', 'School days', 'How many kids were in your class?'],
  ['class-friends', 'School days', 'Who were your close friends in class?'],
  ['sports', 'School days', 'Did you play any sports?'],
  ['siblings-at-school', 'School days', 'How many of your brothers and sisters were at school at the same time as you?'],
  ['teacher', 'School days', 'Which teacher do you still think about?'],
  ['way-to-school', 'School days', 'How did you get to school, and what did you see on the way?'],
  ['school-trouble', 'School days', 'What got you into trouble?'],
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
].map(([id, theme, text]) => ({ id, theme, text }));

// The chapters we suggest, in the order they'd go in a book.
export const THEMES = [...new Set(QUESTIONS.map((question) => question.theme))];

// These suit any chapter, including ones people name themselves.
const FOR_ANY_CHAPTER = [
  ['any-begin', 'Where does this part of your story begin?'],
  ['any-place', 'Where were you living, and what was it like?'],
  ['any-people', 'Who mattered most to you then?'],
  ['any-day', 'What did an ordinary day look like?'],
  ['any-change', 'What happened that changed things?'],
  ['any-smile', 'What still makes you smile about it?'],
].map(([id, text]) => ({ id, text }));

export const questionsFor = (chapter) => [
  ...QUESTIONS.filter((question) => question.theme === chapter.theme),
  ...FOR_ANY_CHAPTER,
];
