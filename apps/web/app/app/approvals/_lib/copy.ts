// The queue's header copy (02 §2.5.1), shared by the list and the detail pages.
export const SUB = "Nothing leaves Marsa without a person's approval. Every number shows where it came from.";

export function headline(count: number) {
  return count === 0
    ? 'Nothing needs your decision'
    : `${count} ${count === 1 ? 'thing needs' : 'things need'} your decision`;
}
