/** A moment, in milliseconds since 1970, UTC. */
export type Timestamp = number;
/** A plain date, `YYYY-MM-DD`, with no time zone, so it never shifts a day. */
export type IsoDate = string;

/** Anything saved must be plain data, because it also goes into backups. */
export type SavedRecord = Record<string, unknown>;
/** Every record, by kind and then by id. */
export type Records = Record<string, Record<string, SavedRecord>>;

/** The app's data with the format number of each kind, so old data always says what it is. */
export interface SavedData {
  formats: Record<string, number>;
  records: Records;
}

/** One step from a format to the next. It gets a record in the older format and gives it back in the newer one. */
export interface FormatChange {
  /** What it does, in plain words, for the message if it fails. */
  what: string;
  change(record: SavedRecord): SavedRecord | Promise<SavedRecord>;
  /** The old name of each field it renames, such as `{ title: 'name' }`. Syncing needs it, or changes to that field are lost. */
  renamed?: Readonly<Record<string, string>>;
}

/** One kind of data that the app keeps, such as Items. */
export interface RecordKind {
  one: string;
  many: string;
  /** What the user calls one record, such as an item's title. Restore uses it to say what would change. */
  nameOf?(record: SavedRecord): string;
  /** Not the user's own data, so it is left out of lists and counts. */
  isHidden?: boolean;
  /** What is wrong with a saved record in the newest format, in words that follow the record's name, or null. */
  problem(record: SavedRecord): string | null;
  /** Oldest first. Never edit or remove one that has been released. */
  changes: readonly FormatChange[];
  /** One made-up record in each older format, oldest first, for the tests. */
  samples: readonly SavedRecord[];
  /** The records a new copy of the app starts with. */
  first?(): Record<string, SavedRecord>;
  /** How each field is joined when two devices changed it. Needed only when `sync` is on. */
  joining?: Record<string, JoiningRule>;
  /** Fields that only make sense as a set, such as a price and its currency. A change to one counts as a change to all. */
  together?: readonly (readonly string[])[];
}
/**
 * When two devices changed a field without seeing each other's change: `ask` keeps both and asks the user, and `later`
 * lets the later one win. `each` is for a list of names or ids in no order, such as labels, and joins it one by one.
 */
export type JoiningRule = 'ask' | 'later' | 'each';
export type RecordKinds = Record<string, RecordKind>;
