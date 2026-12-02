import type { Parent, Root } from 'mdast'
import type { MdxFlowExpression } from 'mdast-util-mdx-expression'
import type {
  MdxJsxAttribute,
  MdxJsxAttributeValueExpression,
  MdxJsxFlowElement,
} from 'mdast-util-mdx-jsx'
import type { VFile } from 'vfile'

import type { Recorder } from './recorder.ts'

type EstreeProgram = NonNullable<NonNullable<MdxFlowExpression['data']>['estree']>
type EstreeExpression = Extract<
  EstreeProgram['body'][number],
  { type: 'ExpressionStatement' }
>['expression']

/** Base error thrown when a `<VHSTape>` element in MDX cannot be resolved into recordings. */
export class VhsTapeElementError extends Error {
  readonly line: number | undefined

  constructor({ line, message }: { line: number | undefined; message: string }) {
    super(`<VHSTape> on line ${line ?? '?'} ${message}`)

    this.name = 'VhsTapeElementError'
    this.line = line
  }
}

/** Thrown when a `<VHSTape>` element has neither a `tape` prop nor child content. */
export class EmptyTapeElementError extends VhsTapeElementError {
  constructor(line: number | undefined) {
    super({ line, message: 'has no tape inside it.' })

    this.name = 'EmptyTapeElementError'
  }
}

/** Thrown when a `<VHSTape>` expression is not a static string or plain template literal. */
export class InvalidTapeExpressionError extends VhsTapeElementError {
  readonly expression: string

  constructor({ line, expression }: { line: number | undefined; expression: string }) {
    super({
      line,
      message: `takes its tape as a plain string or template literal, without \`\${…}\`.`,
    })

    this.name = 'InvalidTapeExpressionError'
    this.expression = expression
  }
}

/** An MDX expression (`{...}`) expected to hold a static tape string or template literal. */
class TapeExpression {
  readonly #node: MdxFlowExpression | MdxJsxAttributeValueExpression

  constructor(node: MdxFlowExpression | MdxJsxAttributeValueExpression) {
    this.#node = node
  }

  /** Extracts the static string or plain template body, throwing {@link InvalidTapeExpressionError} otherwise. */
  readString(line: number | undefined): string {
    const value = this.#staticString()
    if (value === undefined) {
      throw new InvalidTapeExpressionError({ line, expression: this.#node.value })
    }

    return value
  }

  #staticString(): string | undefined {
    const estree = this.#node.data?.estree
    const [statement] = estree?.body ?? []
    if (estree?.body.length !== 1 || statement?.type !== 'ExpressionStatement') {
      return undefined
    }

    return TapeExpression.#literalValue(statement.expression)
  }

  static #literalValue(expression: EstreeExpression): string | undefined {
    if (expression.type === 'Literal' && typeof expression.value === 'string') {
      return expression.value
    }

    if (expression.type === 'TemplateLiteral' && expression.expressions.length === 0) {
      return expression.quasis[0]?.value.cooked ?? undefined
    }

    return undefined
  }
}

/** A `<VHSTape>` element in a page's MDX tree. */
export class VhsTapeElement {
  static readonly #COMPONENT = 'VHSTape'

  readonly #node: MdxJsxFlowElement

  private constructor(node: MdxJsxFlowElement) {
    this.#node = node
  }

  /**
   * Remark plugin that extracts each `<VHSTape>`'s tape source, records it via `recorder`, and
   * replaces the element's children (and any `tape` prop) with the serialized `recordings` prop.
   */
  static readonly remarkPlugin =
    ({ recorder }: { recorder: Recorder }): ((tree: Root, file: VFile) => Promise<void>) =>
    async (tree, file) => {
      const source = String(file.value)
      const importer = file.path === '' ? undefined : file.path

      const settled = await Promise.allSettled(
        VhsTapeElement.findAll(tree).map(async (element) =>
          element.resolveRecordings({ source, recorder, importer }),
        ),
      )

      // Every tape settles first, so the rest still get recorded and the page reports its first
      // failing tape rather than whichever failed soonest.
      const failure = settled.find((result) => result.status === 'rejected')
      if (failure !== undefined) {
        throw failure.reason
      }
    }

  /** Every `<VHSTape>` element under `parent`, however deep, in the page's order. */
  static findAll(parent: Parent): VhsTapeElement[] {
    return parent.children.flatMap((node) => {
      if (node.type === 'mdxJsxFlowElement' && node.name === VhsTapeElement.#COMPONENT) {
        return [new VhsTapeElement(node)]
      }

      return 'children' in node ? VhsTapeElement.findAll(node) : []
    })
  }

  /** Records the element's tape and replaces its children with the serialized `recordings` prop. */
  async resolveRecordings({
    source,
    recorder,
    importer,
  }: {
    source: string
    recorder: Recorder
    importer: string | undefined
  }): Promise<void> {
    const tape = this.#extractTape(source)
    const alt = this.#stringAttribute('alt') ?? `<VHSTape> on line ${this.#line ?? '?'}`

    const recordings = await recorder.record(
      importer === undefined ? { source: tape, alt } : { source: tape, alt, importer },
    )

    this.#setRecordingsProp(JSON.stringify(recordings))
  }

  get #line(): number | undefined {
    return this.#node.position?.start.line
  }

  #attribute(name: string): MdxJsxAttribute | undefined {
    return this.#node.attributes.find(
      (attribute): attribute is MdxJsxAttribute =>
        attribute.type === 'mdxJsxAttribute' && attribute.name === name,
    )
  }

  #stringAttribute(name: string): string | undefined {
    const value = this.#attribute(name)?.value
    return typeof value === 'string' ? value : undefined
  }

  #extractTape(source: string): string {
    const tapeAttr = this.#attribute('tape')
    if (tapeAttr !== undefined) {
      return this.#attributeTape(tapeAttr)
    }

    return this.#childrenTape(source)
  }

  #childrenTape(source: string): string {
    const { children } = this.#node
    const [first] = children
    if (first?.type === 'mdxFlowExpression' && children.length === 1) {
      return new TapeExpression(first).readString(this.#line)
    }

    const start = first?.position?.start.offset
    const end = children.at(-1)?.position?.end.offset
    if (start === undefined || end === undefined) {
      throw new EmptyTapeElementError(this.#line)
    }

    return source.slice(start, end)
  }

  #attributeTape({ value }: MdxJsxAttribute): string {
    if (value === null || value === undefined) {
      throw new EmptyTapeElementError(this.#line)
    }

    if (typeof value === 'string') {
      return value
    }

    return new TapeExpression(value).readString(this.#line)
  }

  #setRecordingsProp(serialized: string): void {
    this.#node.attributes = [
      ...this.#node.attributes.filter(
        (attribute) =>
          attribute.type !== 'mdxJsxAttribute' ||
          (attribute.name !== 'tape' && attribute.name !== 'recordings'),
      ),
      { type: 'mdxJsxAttribute', name: 'recordings', value: serialized },
    ]

    this.#node.children = []
  }
}
