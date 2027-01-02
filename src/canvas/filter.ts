import { parseFilter as compileFilter, type FilterProgram } from "../filter-effects/index.js"

export type Filter = FilterProgram

export function parseFilter(value: string, fontSize: number): Filter | undefined {
  return compileFilter(value, {
    length: (token) => {
      const m = /^([-+]?(?:\d*\.)?\d+)(em|rem)$/.exec(token)
      return m ? Number(m[1]) * (m[2] === "em" ? fontSize : 16) : NaN
    },
  })
}
