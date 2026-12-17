export interface Measurement {
  day: string;
  id: string;
  project: string;
  projectKey: string;
  client: string;
  title: string;
  ticket: string;
  actor: 'human' | 'agent';
  ms: number;
  intervals: { start: number; end: number; reviewed?: true }[];
}
