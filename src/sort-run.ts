// The sorting as a run: card after card, stopped when the model goes silent, never by one bad answer.

import { LocalModelUnanswered } from './client.ts'
import { nameTopics, sortComments, type Ask, type CommentCard } from './sort-comments.ts'

export interface SortRunPorts {
  /** Asks the model. Throws `LocalModelUnanswered` when the server does not answer, anything else on a bad answer. */
  ask: Ask
  /** True once the run was cancelled. */
  aborted: () => boolean
  /** False once the person left the analysis: nothing more is asked, nothing more is written. */
  active: () => boolean
  /** Before the first request: the saved analysis learns that a sorting is under way. */
  onStart: () => void | Promise<void>
  /** The topics were just named (not called when the analysis already had them). */
  onTopics: (topics: string[]) => void
  /** One card is sorted. `left`: cards still to sort after this one. */
  onCard: (card: CommentCard, sorted: Awaited<ReturnType<typeof sortComments>>, left: number) => void | Promise<void>
}

/**
 * Sorts `cards` one by one. `allCards`: every card of comments of the study, sorted or not, read to name the topics
 * when `topics` is empty; topics already named are used as they are, so a sorting that starts again keeps one list.
 * A card the model answers badly (answer cut for length, not the JSON asked for, no comment placed) is skipped. A request
 * the server does not answer stops everything (`unanswered`): the next cards would wait for nothing.
 */
export async function runSort(cards: CommentCard[], allCards: CommentCard[], topics: string[], ports: SortRunPorts): Promise<{ left: number; unanswered: boolean }> {
  let left = cards.length
  const going = () => !ports.aborted() && ports.active()
  const { ask } = ports
  try {
    await ports.onStart()
    let names = topics
    if (names.length === 0) {
      names = await nameTopics(allCards, ask)
      if (going()) ports.onTopics(names)
    }
    for (const card of cards) {
      if (!going()) break
      try {
        const sorted = await sortComments(card, names, ask)
        if (!going()) break
        left -= 1
        await ports.onCard(card, sorted, left)
      } catch (error) {
        if (error instanceof LocalModelUnanswered) throw error
        // A bad answer does not deprive the next cards.
        if (!ports.aborted()) console.error('[local-model] sort', card.componentId, error)
      }
    }
  } catch (error) {
    // The model does not answer: the sorting stops and the sorted cards are kept. It names too few topics: the
    // comments stay as they are. Either way the rest of the analysis goes on.
    if (ports.aborted()) return { left, unanswered: false }
    console.error('[local-model] sort', error)
    return { left, unanswered: error instanceof LocalModelUnanswered }
  }
  return { left, unanswered: false }
}
