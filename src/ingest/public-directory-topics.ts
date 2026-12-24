/**
 * The nine topics a publication can carry, as the program that assigns them states them
 * (scripts/publications/weekly_topics.py). A test keeps the two lists identical.
 */
export const topicModel = "gpt-6.1-terra";
export const topicDefinitions: [name: string, covers: string][] = [
  ["Research data", "only datasets, databases, repositories, registries and data standards as the main contribution"],
  ["Medical imaging", "clinical or biomedical image acquisition, processing or evaluation"],
  ["Rehabilitation and accessibility", "rehabilitation, functional recovery, assistive systems or accessibility"],
  ["Neuroscience", "brain, cognition, nervous-system mechanisms or neural function"],
  ["Public health", "populations, surveillance, prevention, exposures, disparities, workforce or health policy"],
  ["Clinical care", "diagnosis, treatment, care delivery, trials, practice or patient management"],
  ["Disease research", "disease mechanisms or research whose primary aim is understanding a disease"],
  ["Biomedical and life sciences", "basic biological or biomedical mechanisms, organisms, methods or translational work"],
  ["Other science", "the title, venue and indexed terms support none of the categories above"],
];
