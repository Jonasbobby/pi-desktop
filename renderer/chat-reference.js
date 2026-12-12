function chatStorageScope({ cwd = null, general, projectId, legacyProjectPath, sessionId = null, temporary } = {}) {
  const legacyProject = general ? 'pi-desktop:general' : (legacyProjectPath ?? cwd);
  temporary = temporary === true;
  // The numeric version distinguishes stable references from old path-based keys.
  const legacy = JSON.stringify([legacyProject, sessionId, temporary]);
  return {
    project: projectId ?? legacyProject,
    key: projectId ? JSON.stringify([1, projectId, sessionId, temporary]) : legacy,
    legacyKey: projectId && !temporary ? legacy : undefined,
    temporary,
  };
}

if (typeof module !== 'undefined') module.exports = { chatStorageScope };
