import { z } from 'zod'
import { mappingSchema } from '../core/openapi.js'
import { dependencySchema } from '../core/pins.js'
import { baselineSchema } from '../core/baseline.js'
import { requestSchema } from '../core/revocation.js'
import { partTransferSchema, transferSchema } from '../core/transfer.js'
import { behaviorSchema, statementSchema, releaseStatementSchema } from '../core/behavior.js'
import { suitesSchema } from '../core/suite-profiles.js'
import { requirementsSchema } from '../core/recommend.js'
import { hubSchema } from '../core/identity.js'
import { profileSchema, listingSchema } from '../core/ecosystem.js'
import { indexesSchema, marketSchema } from '../core/market.js'
import { intakeSchema } from '../core/intake-sources.js'
import { installChecksSchema } from '../core/install-checks.js'
import { registrySchema, workerSchema } from '../core/config.js'
import { writeFile, readFile } from 'node:fs/promises'
import { ensure, pretty } from '../core/io.js'
for (const [name, schema] of Object.entries({
  hub: hubSchema,
  publisher: profileSchema,
  listing: listingSchema,
  indexes: indexesSchema,
  intake: intakeSchema,
  'install-checks': installChecksSchema,
  market: marketSchema,
  requirements: requirementsSchema,
  mapping: mappingSchema,
  dependencies: dependencySchema,
  transfer: transferSchema,
  'part-transfer': partTransferSchema,
  revocation: requestSchema,
  revocations: baselineSchema,
  behavior: behaviorSchema,
  suites: suitesSchema,
  statement: statementSchema,
  'release-statement': releaseStatementSchema,
  registry: registrySchema,
  worker: workerSchema,
})) {
  const file = new URL('../spec/' + name + '.schema.json', import.meta.url)
  const data = pretty(z.toJSONSchema(schema, { io: 'input' }))
  if (process.argv.includes('--check'))
    ensure(
      (await readFile(file, 'utf8')).replaceAll('\r\n', '\n') === data,
      'Regenerate ' + name + ' schema with npm run schemas',
    )
  else await writeFile(file, data)
}
