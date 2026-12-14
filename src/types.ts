/** Every saved record carries these, so two devices can be combined safely. */
export interface Rec {
  id: string;
  updatedAt: number;
  /** Deleted things are marked, not erased, so a delete reaches other devices and can be undone. */
  deleted?: boolean;
}
export const POSITIONS = ["A", "M", "D", "LSM", "DM", "FOGO", "G"] as const;
export type Position = (typeof POSITIONS)[number] | "";

export interface Team extends Rec { name: string }
export interface Player extends Rec {
  teamId: string;
  season: number;
  /** Text, not a number: "0" and "00" are different jerseys. */
  number: string;
  name: string;
  position: Position;
  classYear: string;
}
export type Site = "Home" | "Away" | "Neutral";
export interface Game extends Rec {
  opponentId: string;
  date: string; // YYYY-MM-DD
  season: number;
  site: Site;
  notes: string;
}
export const DU_ID = "team-denver";
