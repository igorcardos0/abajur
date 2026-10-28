// Which composed character an agent is drawn with (SEC-057, rest of SEC-033). Pure: no PixiJS.
//
// Every distinct name used to compose its own 72 frames into the atlas (about 0.32 MiB on the CPU and another copy on the
// GPU), and atlas entries are never freed. Agent names come from outside (the `agent_type` of the events), so a hostile
// repository or a prompt injection could make hundreds of names appear and grow the atlas without bound (400 names = 128 MiB).
// Now:
//   - a team agent (recipes.json) is always drawn as itself;
//   - a visitor is drawn with its own derived look (visitorRecipe) and two names with the SAME look share one composition;
//   - at most MAX_VISITOR_LOOKS visitor looks are ever composed; a visitor that would need a new one past the cap reuses one
//     of the composed looks, picked by the hash of its name (stable for the session: the list only grows up to the cap).
// The atlas then holds at most (team agents + MAX_VISITOR_LOOKS) characters, whatever the number of names.
import { fnv1a32, isTeamAgent, visitorRecipe } from '@escritorio/brand-assets/pixel';

/** Visitor looks composed at most (each one is 72 frames in the atlas). */
export const MAX_VISITOR_LOOKS = 24;
/** Names remembered at most; past it the memo starts over (the answer for a name does not change). */
const MAX_MEMO = 4096;

export class CharacterLooks {
  private readonly byLook = new Map<string, string>();
  private readonly looks: string[] = [];
  private memo = new Map<string, string>();

  /** Name whose composed frames this agent is drawn with (a key of the atlas). */
  drawnAs(name: string): string {
    const known = this.memo.get(name);
    if (known !== undefined) return known;
    const drawn = this.resolve(name);
    if (this.memo.size >= MAX_MEMO) this.memo = new Map();
    this.memo.set(name, drawn);
    return drawn;
  }

  /** Visitor looks composed so far (≤ MAX_VISITOR_LOOKS). */
  get visitorLooks(): number {
    return this.looks.length;
  }

  private resolve(name: string): string {
    if (isTeamAgent(name)) return name;
    const look = JSON.stringify(visitorRecipe(name));
    const same = this.byLook.get(look);
    if (same !== undefined) return same;
    if (this.looks.length < MAX_VISITOR_LOOKS) {
      this.byLook.set(look, name);
      this.looks.push(name);
      return name;
    }
    return this.looks[fnv1a32(name) % this.looks.length] ?? name;
  }
}
