import { request, secret, serviceURL } from './http.js'
import { ensure } from './io.js'

// Client carries only the project credential, never server paths or signing material.
export function client(url, project, tokenEnv = 'ORGKIT_TOKEN') {
  const base = serviceURL(url).href.replace(/\/$/, '')
  ensure(/^[a-z][a-z0-9-]{0,47}$/.test(project), 'Invalid project')
  const token = secret(tokenEnv)
  return async (route, data) => {
    ensure(/^[a-z]+$/.test(route), 'Invalid API operation')
    const endpoint =
      route === 'projects' ? base + '/v1/projects' : base + '/v1/projects/' + project + '/' + route
    return request(endpoint, token, data, 300000)
  }
}
