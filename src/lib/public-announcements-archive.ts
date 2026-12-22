// The released text of every SUPERSEDED version of a public announcement, exactly as released.
//
// Never edit an entry here. Each one is the text a version was published with, and its SHA-256 is
// recorded in the announcement's `versions` list in public-announcements.ts; the test suite
// recomputes it. To correct a published record, add a new version to the announcement and move the
// text it replaces into this file unchanged.

import type { AnnouncementContent } from './public-announcements';

export const ARCHIVED_VERSIONS: Record<string, Record<number, AnnouncementContent>> = {
  'ananta-first-model-september-2027': {
    1: {
      title: 'The first ANANTA model is planned for release by September 2027',
      dek: 'ANANTA is EduRankAI\'s foundation model research programme. Its first model is planned for release by September 2027. EVS, the existing experimental model programme, continues to develop the capabilities that contribute to it.',
      facts: [
        { label: 'First model', value: 'Planned for release by September 2027' },
        { label: 'Experimental programme', value: 'EVS, in progress now' },
        { label: 'Research questions', value: 'Published on the research page' },
        { label: 'Not covered here', value: 'Architecture, size, training data and evaluation results' },
      ],
      sections: [
        {
          heading: 'The question behind ANANTA',
          paragraphs: [
            'A child at a blackboard learns arithmetic from a handful of worked examples and a teacher who explains why they work. The most capable language models learn from very large volumes of text. The distance between those two ways of learning is the question EduRankAI\'s research is organised around.',
            'The research programme has published the questions it is working on:',
          ],
          list: [
            'Can a model learn a subject from one well-written textbook, rather than from vast quantities of text?',
            'What does an architecture look like when reasoning is its primary operation, rather than a side effect?',
            'How can a system update its understanding of the world from a few examples, as people do?',
            'What is the smallest model that can reason well across domains?',
            'How should a model be evaluated when the goal is reasoning, rather than passing benchmarks?',
          ],
        },
        {
          heading: 'Why education is where it is tested',
          paragraphs: [
            'Learning is where intelligence is most visible and most testable. To explain a concept to one particular learner, at that learner\'s pace and starting from what they already know, a model has to represent the subject, the learner and the gap between them. That is why EduRankAI develops and evaluates its models in education first.',
          ],
        },
        {
          heading: 'EVS and ANANTA',
          paragraphs: [
            'EVS is EduRankAI\'s existing experimental model development programme. Its capabilities are being enhanced progressively, and that work contributes to ANANTA.',
            'The first ANANTA model is one release within the programme. It is not the completion of EduRankAI\'s research architecture, which continues to be developed after it.',
          ],
        },
        {
          heading: 'What this announcement does not cover',
          paragraphs: [
            'This announcement does not describe ANANTA\'s architecture, size, training data or evaluation results. That information is confidential research and is not published here.',
          ],
        },
      ],
    },
    2: {
      title: 'The first ANANTA model is planned for release by September 2027',
      dek: 'ANANTA is EduRankAI\'s foundation model research programme. Its first model is planned for release by September 2027. EVS, the existing experimental model programme, continues to develop the capabilities that contribute to it.',
      facts: [
        { label: 'First model', value: 'Planned for release by September 2027' },
        { label: 'Experimental programme', value: 'EVS, in progress now' },
        { label: 'Research questions', value: 'Published on the ANANTA programme page' },
        { label: 'Not covered here', value: 'Architecture, size, training data and evaluation results' },
      ],
      sections: [
        {
          heading: 'The questions behind ANANTA',
          paragraphs: [
            'ANANTA studies how a model can learn, reason and generalise more like a careful human learner: from fewer, better-structured examples, with reasoning as its primary operation, and with knowledge it can revise as it learns more. The programme has published the questions it is working on:',
          ],
          list: [
            'Can a model learn a subject from one well-written textbook, rather than from vast quantities of text?',
            'What does an architecture look like when reasoning is its primary operation, rather than a side effect?',
            'How can a system update its understanding of the world from a few examples, as people do?',
            'What is the smallest model that can reason well across domains?',
            'How should a model be evaluated when the goal is reasoning, rather than passing benchmarks?',
          ],
        },
        {
          heading: 'Where it is evaluated',
          paragraphs: [
            'ANANTA models are evaluated on reasoning across domains, including mathematics, the sciences, language and education. Education is one of those domains rather than the whole of the programme: explaining a concept to a particular learner, from what that learner already knows, is a demanding test of whether a model represents a subject or only reproduces text about it.',
          ],
        },
        {
          heading: 'EVS and ANANTA',
          paragraphs: [
            'EVS is EduRankAI\'s existing experimental model development programme. Its capabilities are being enhanced progressively, and that work contributes to ANANTA.',
            'The first ANANTA model is one release within the programme. It is not the completion of EduRankAI\'s research architecture, which continues to be developed after it.',
          ],
        },
        {
          heading: 'What this announcement does not cover',
          paragraphs: [
            'This announcement does not describe ANANTA\'s architecture, size, training data or evaluation results. That information is confidential research and is not published here. Results will be published with the evaluation that produced them.',
          ],
        },
      ],
    },
  },
};

/** The text of a given version: archived if superseded, otherwise null (use the live entry). */
export function archivedContent(slug: string, version: number): AnnouncementContent | null {
  return ARCHIVED_VERSIONS[slug]?.[version] || null;
}
