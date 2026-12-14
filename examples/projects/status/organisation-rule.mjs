// SPDX-License-Identifier: MIT
// One imported node for the organisation and another for the IT department.
// Neither the project code nor the caller can select the resource prefix.
export const organisationProject = (id) => 'projects/' + id + '/imported/imported'
export const organisationTracker =
  /^projects\/([a-z][a-z0-9-]{0,47})\/imported\/imported\/desk\/tracker$/
