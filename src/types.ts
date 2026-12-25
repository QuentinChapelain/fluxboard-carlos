// The small part of the application's types that this code needs. In the application these objects carry more fields.
// Some names are French, as in the application: `verbatim` is a comment, `unité` one comment of one column, `gravité` how
// serious it is, `polarité` its tone.

/** A comment as the application holds it: its number, its text and where it comes from in the file. */
export interface SampledVerbatim {
  k?: number
  text: string
  rowIndex: number
  column?: string
}

/** A card of comments that nobody sorted yet. */
export interface FactCardQualiPending {
  sampledVerbatims?: SampledVerbatim[]
}

export type ThemePolarity = 'positive' | 'negative' | 'mixed' | 'neutral'
/** Prevents the task, gets in its way, or neither. */
export type UniteGravite = 'bloquant' | 'gene' | 'aucune'

/** The answer before the checks. */
export interface QualiCitationsRaw {
  componentId: string
  angle: 'subject'
  angleRationale: string
  confidence: number
  themes: Array<{ label: string; unites: number[]; citations: Array<{ k: number; verbatim: string }> }>
  unites: Array<{ k: number; polarite: ThemePolarity; gravite: UniteGravite }>
}

export interface ThematicCitation {
  verbatim: string
  rowIndex: number
  column?: string
  k?: number
}

export interface ThematicUnite {
  k: number
  rowIndex: number
  column: string
  polarite: ThemePolarity
  gravite: UniteGravite
  /** The topics on which this comment asks for something. */
  demandes?: string[]
  /** What the comment says of each of its topics. */
  tons?: Record<string, ThemePolarity>
}

export interface ThematicTheme {
  label: string
  verbatimRowIndexes: number[]
  /** Counted by the code. */
  mentionsCount: number
  dominantPolarity: ThemePolarity
  citations: ThematicCitation[]
  unites?: number[]
}

/** The sorted card, after the checks. */
export interface ThematicEnrichment {
  componentId: string
  angle: 'subject'
  angleRationale: string
  confidence: number
  themes: ThematicTheme[]
  unites?: ThematicUnite[]
  unitesNonClassees?: Array<{ k: number; rowIndex: number; column: string }>
}

/** What the application knows of a file before the model reads anything. */
export interface DataProfile {
  source: string
  sourceLabel?: string
  columns: Array<{ name: string; family: string; sample: string[] }>
  semanticProfile?: { columns?: Array<{ name: string; semanticRole?: string }> }
}

/** Facts counted by the code on each column. */
export interface RawStats {
  rowCount: number
  columns: Array<{ name: string; family: string; uniqueCount: number; min: number | null; max: number | null; topValues: Array<{ value: string; count: number }> }>
}

/** What the model may say of a column. */
export const READ_ROLES = {
  note: 'a grade given by a person',
  mesure: 'a quantity or a rank',
  groupe: 'a category that comes back',
  commentaire: 'an opinion in free text',
  reponse_courte: 'a short text about a fact',
  date: 'a day, a month or a year',
  identifiant: 'what names a row or a person',
} as const
export type ColumnReading = { role: keyof typeof READ_ROLES }

/** What the code says of an observation: a gap, a gap to take with care, or a tie. */
export type ObservationLabel = 'écart' | 'à nuancer' | 'égalité'

/** The comments of the people an observation is about: addresses, the text is read in the rows of the file. */
export interface ObservationQuotes {
  /** Who they are, as the screen says it. */
  who: string
  sourceLabel: string
  /** The columns of free text. */
  columns: string[]
  rowIndexes: number[]
  /** On a gap, those whose own result is closer to their group's figure than to the other group's. */
  bearing?: number[]
}

/** A lead as it is kept: the observation and the row of the comment are addresses, like above. */
export interface ModelLead {
  observationId: string
  rowIndex: number
  /** What could explain the gap. */
  texte: string
  /** What to look at to know. */
  verifier: string
}
