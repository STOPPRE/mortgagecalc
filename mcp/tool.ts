import type * as z from 'zod'
import type { Given } from './view/contract'

export interface Tool<I extends z.ZodObject = z.ZodObject, O extends z.ZodObject = z.ZodObject> {
  name: string
  title: string
  description: string
  input: I
  output: O
  /** True when the answer uses this week's rates, so the same question can get a new answer. */
  live: boolean
  /** True when chat apps can show the answer as an interactive view. `run` then returns the view's numbers too. */
  hasView?: boolean
  /** `text` is the whole answer in words, a line each. `data` is the whole answer as numbers. */
  run: (input: z.output<I>) => Promise<{ text: string[]; data: z.input<O>; view?: Given }>
}

/** Ties a tool's code to its own schemas, so the two can't drift apart. */
export const calculator = <I extends z.ZodObject, O extends z.ZodObject>(tool: Tool<I, O>) => tool
