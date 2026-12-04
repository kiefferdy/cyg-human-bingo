export type PromptKind = 'action' | 'partner' | 'shared'
export interface Prompt {
  id: string
  kind: PromptKind
  title: string
  instruction: string
  detail: string
  example: string
}
export interface DeckIssue { id: string | null; field?: Exclude<keyof Prompt, 'id'>; message: string }
export interface Round {
  id: string
  phase: 'lobby' | 'playing' | 'ended'
  startsAt: number | null
  endsAt: number | null
  prizes: number
  prompts: Prompt[]
}
export interface GameState {
  round: Round | null
  player: { id: string; nickname: string } | null
  claimed: string[]
  serverNow: number
}
export interface HostState { draft: Prompt[]; revision: number; round: Round | null; serverNow: number }
export interface HostRoster {
  players: { id: string; nickname: string; score: number }[]
  rosterToken: string
  scoringOpen: boolean
  scoreRound: { id: string; sequence: number } | null
}
export interface Standing { rank: number; nickname: string; score: number }
export interface LeaderboardState { round: Omit<Round,'prompts'> | null; standings: Standing[]; serverNow: number }
export const kindLabels: Record<PromptKind, string> = {
  action: 'Do this together', partner: 'Find someone · Partner clue', shared: 'Find someone · Shared connection',
}
export const maxRequestBytes = 96 * 1024
export const draftSizeMessage = 'This draft exceeds the 96 KiB save limit. Shorten the text or remove prompts before saving.'

const actions = [
  ['Swap favorite movies', 'Swap favorite movies. What makes your partner’s pick worth watching?', 'Movie pick', 'Ratatouille — the kitchen scene!'],
  ['Teach a greeting', 'Teach each other a greeting and try saying it back.', 'Greeting I learned', 'Maayong buntag'],
  ['Play bato-bato-pik', 'Play a round of bato-bato-pik together. Which move won, or did you tie?', 'Our winning move', 'Scissors'],
  ['Guess an animal', 'Give two clues about an animal. Can your partner guess it?', 'Mystery animal', 'Penguin'],
  ['Tell a three-word story', 'Take turns adding words until you have a three-word story.', 'Our tiny story', 'Mangoes saved Christmas'],
  ['Design a parol', 'Pick two colors you would use if you made a parol together.', 'Our parol colors', 'Amber and plum'],
  ['Teach a game rule', 'Teach one rule from a game you know. Ask your partner for one of theirs.', 'Game rule to remember', 'Our family deals seven cards'],
  ['Trade study breaks', 'Swap ideas for a five-minute study break. Which would you try?', 'Study break idea', 'Sketch the view outside'],
  ['Share a small kindness', 'Each share one small thing someone did that made your day.', 'A little kindness', 'A classmate saved me a seat'],
  ['Name your team', 'If you teamed up for game night, what would you call yourselves?', 'Our team name', 'Team Taho'],
  ['Build a merienda combo', 'Each pick one item for the merienda you would share.', 'Our merienda combo', 'Turon and buko juice'],
  ['Pick a playlist opener', 'Choose a song together to start tonight’s playlist.', 'Our opening song', 'Joy to the World'],
  ['Invent a victory cheer', 'Make up a quick victory cheer and try it once together.', 'Our cheer', 'Bawi tayo!'],
] as const
const partners = [
  ['Wearing glasses today', 'Find someone wearing glasses today. What frame color would they choose next?', 'Frame color pick', 'Forest green'],
  ['Knows how to play Uno', 'Find someone who knows Uno. Which card do they love to play?', 'Favorite Uno card', 'Reverse'],
  ['Helps decorate for Christmas', 'Find someone who has helped put up Christmas decorations. What did they put up?', 'Christmas decoration', 'A parol by the door'],
  ['Likes to draw or doodle', 'Find someone who likes to draw. What usually shows up in their doodles?', 'Go-to doodle', 'Tiny cats'],
  ['Plays an instrument', 'Find someone who can play an instrument. Which one do they play?', 'Their instrument', 'Ukulele'],
  ['Picks savory merienda', 'Find someone who prefers savory merienda over sweet. Ask for a recommendation.', 'Savory snack pick', 'Siomai'],
] as const
const connections = [
  ['A friend in common', 'Find someone with whom you share a friend. How do you both know them? A group or place is enough.', 'Our connection', 'From choir'],
  ['Wearing the same color', 'Find someone wearing a color you have on, too. What color matches?', 'Our matching color', 'Navy blue'],
  ['Play the same video game', 'Find someone who plays a video or mobile game you also play. Which one?', 'Game we both play', 'Minecraft'],
  ['Like the same Christmas song', 'Find a Christmas song you both like. Which one made the list?', 'Our Christmas song', 'Silent Night'],
  ['Order the same snack', 'Find someone who would order the same snack as you. What would you split?', 'Snack we would split', 'Cheese sticks'],
  ['Study at the same time', 'Find someone who likes to study at the same time of day as you. When is that?', 'Our study time', 'Early evening'],
] as const
function prompts(kind: PromptKind, prefix: string, items: ReadonlyArray<readonly [string,string,string,string]>): Prompt[] {
  return items.map(([title,instruction,detail,example], i) => ({
    id: prefix + '-' + String(i + 1).padStart(2, '0'), kind, title, instruction, detail, example,
  }))
}
// Keep IDs independent of card position and editable wording.
const action = prompts('action','act',actions)
const partner = prompts('partner','partner',partners)
const shared = prompts('shared','shared',connections)
export const seedPrompts: Prompt[] = [
  ...partners.flatMap((_,i) => [action[i*2],partner[i],action[i*2+1],shared[i]]), action[12],
]

const starterIds = new Set(seedPrompts.map(p => p.id))
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export function validPromptId(id: string) {
  return starterIds.has(id) || uuid.test(id)
}

export function validateDeck(deck: Prompt[]): DeckIssue[] {
  const issues: DeckIssue[] = []
  if (!deck.length) issues.push({id:null, message:'Add at least one prompt to start a round.'})
  if (new Set(deck.map(p => p.id)).size !== deck.length || deck.some(p => !validPromptId(p.id))) {
    issues.push({id:null, message:'Each prompt needs its own valid ID.'})
  }
  for (const p of deck) {
    if (!Object.hasOwn(kindLabels,p.kind)) issues.push({id:p.id,field:'kind',message:'Choose a prompt type.'})
    for (const [key,label,max] of [['title','Card title',100],['instruction','What players do or ask',300],['detail','Detail to remember',80]] as const) {
      if (!p[key].trim() || p[key].length > max) issues.push({id:p.id,field:key,message:label + ' must be filled in and fit within ' + max + ' characters.'})
    }
    if (p.example.length > 120) issues.push({id:p.id,field:'example',message:'Shorten the example to 120 characters.'})
  }
  return issues
}
