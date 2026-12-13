import React from 'react'
import { ArrowLeft, CircleCheck } from 'lucide-react'
import { OutputMetrics } from './panels'

const maxItems = 5
const maxFields = 8
const count = (n, label) => n + ' ' + label + (n === 1 ? '' : 's')
function short(text, limit) {
  return text.length <= limit ? text : text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '') + '…'
}

// Keep provider data as text. Never interpret returned HTML, links or field names.
function Value({ value }) {
  if (Array.isArray(value)) return <i>{count(value.length, 'item')}</i>
  if (value !== null && typeof value === 'object')
    return <i>{count(Object.keys(value).length, 'field')}</i>
  if (value === '') return <i>Empty string</i>
  if (typeof value !== 'string') return <code>{String(value)}</code>
  const text = short(value, 240)
  return /^[\w.-]{32,}$/.test(text) ? <code>{text}</code> : <bdi>{text}</bdi>
}

function Fields({ item }) {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return <Value value={item} />
  const keys = Object.keys(item)
  if (!keys.length) return <i>No fields</i>
  return (
    <>
      <dl>
        {keys.slice(0, maxFields).map((key) => (
          <div key={key}>
            <dt>
              <bdi>{key ? short(key, 60) : '""'}</bdi>
            </dt>
            <dd>
              <Value value={item[key]} />
            </dd>
          </div>
        ))}
      </dl>
      {keys.length > maxFields && (
        <small>
          Showing {maxFields} of {keys.length} fields
        </small>
      )}
    </>
  )
}

export function ActionResult({ op, receipt, back }) {
  const { output } = receipt
  const list = Array.isArray(output)
  const items = list ? output.slice(0, maxItems) : [output]
  return (
    <section className="action-result" aria-label="Action result">
      <div>
        <h3>
          <CircleCheck aria-hidden="true" />
          <span role="status">Request completed</span>
        </h3>
        <button className="link" onClick={back}>
          <ArrowLeft />
          Back to actions
        </button>
      </div>
      <div>
        <strong>
          {op.id} · {op.port}.{op.action}
        </strong>
        {list && (
          <small>
            {output.length > maxItems && 'First ' + maxItems + ' of '}
            {count(output.length, 'item')}
          </small>
        )}
      </div>
      <OutputMetrics value={output}>
        {items.length ? (
          <ol role="list">
            {items.map((item, index) => (
              <li key={index}>
                <Fields item={item} />
              </li>
            ))}
          </ol>
        ) : (
          <p>No items returned.</p>
        )}
      </OutputMetrics>
      <details>
        <summary>Full JSON</summary>
        <pre>{JSON.stringify(receipt, null, 2)}</pre>
      </details>
    </section>
  )
}
