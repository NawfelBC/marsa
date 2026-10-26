// "@Reema" in a shipment note (02 §2.13): who in the team is meant. A full name always wins; a first name
// counts only when one person has it, since notifying the wrong person is worse than notifying nobody.

export function mentionedUsers(text: string, team: Array<{ id: string; name: string }>): string[] {
  const found = new Set<string>();
  // An @ at the start or after a space or bracket: never inside an email address.
  for (const match of text.matchAll(/(?:^|[\s(])@([\p{L}][\p{L}'-]*(?: [\p{L}][\p{L}'-]*){0,3})/gu)) {
    const words = match[1]!.toLowerCase().split(' ');
    // The longest run of words after the @ that is someone's full name, else a unique first name.
    let hit: string | null = null;
    for (let n = words.length; n >= 2 && !hit; n--) {
      const name = words.slice(0, n).join(' ');
      const people = team.filter((u) => u.name.toLowerCase() === name);
      if (people.length === 1) hit = people[0]!.id;
    }
    if (!hit) {
      const first = team.filter((u) => u.name.toLowerCase().split(' ')[0] === words[0]);
      if (first.length === 1) hit = first[0]!.id;
    }
    if (hit) found.add(hit);
  }
  return [...found];
}
