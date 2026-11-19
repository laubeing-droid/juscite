import { describe, expect, it } from 'vitest'
import {
  isNoProjectWorkspaceRoot,
  NO_PROJECT_WORKSPACE_ROOT
} from '@shared/workspace-context'
import {
  isInternalTemporaryWorkspace,
  isJusciteDocumentWorkspace,
  isJusciteResearchWorkspace,
  normalizeWorkspaceRoot,
  workspaceRootIdentityKey
} from './workspace-path'

describe('no-project workspace', () => {
  it('recognizes both the portable marker and expanded home paths', () => {
    expect(isNoProjectWorkspaceRoot(NO_PROJECT_WORKSPACE_ROOT)).toBe(true)
    expect(isNoProjectWorkspaceRoot('/Users/test/Desktop')).toBe(true)
    expect(isNoProjectWorkspaceRoot('C:\\Users\\test\\Desktop\\')).toBe(true)
    // Legacy pre-v0.3.17 path must still be recognized
    expect(isNoProjectWorkspaceRoot('/Users/test/.juscite/no_project_workspace')).toBe(true)
  })

  it('does not treat files/dirs under Desktop as no-project', () => {
    expect(isNoProjectWorkspaceRoot('/Users/test/Desktop/foo')).toBe(false)
    expect(isNoProjectWorkspaceRoot('/Users/test/Desktop/juscite')).toBe(false)
  })

  it('does not misclassify a real project named Desktop', () => {
    expect(isNoProjectWorkspaceRoot('/Users/test/projects/Desktop')).toBe(false)
    expect(isNoProjectWorkspaceRoot('/data/Desktop')).toBe(false)
  })

  it('canonicalizes expanded paths to one stable identity', () => {
    expect(normalizeWorkspaceRoot('/Users/test/Desktop')).toBe(
      NO_PROJECT_WORKSPACE_ROOT
    )
    expect(workspaceRootIdentityKey('/Users/test/Desktop')).toBe(
      NO_PROJECT_WORKSPACE_ROOT
    )
    expect(workspaceRootIdentityKey(NO_PROJECT_WORKSPACE_ROOT)).toBe(
      NO_PROJECT_WORKSPACE_ROOT
    )
  })

  it('does not change ordinary project paths', () => {
    expect(normalizeWorkspaceRoot('/Users/test/juscite')).toBe('/Users/test/juscite')
    expect(isNoProjectWorkspaceRoot('/Users/test/juscite')).toBe(false)
  })

  it('keeps document-writing scratch workspace out of project and code-thread views', () => {
    expect(isJusciteDocumentWorkspace('~/.juscite/document-workspace')).toBe(true)
    expect(isJusciteDocumentWorkspace('/Users/test/.juscite/document-workspace')).toBe(true)
    expect(isJusciteDocumentWorkspace('~/.juscite/research-workspace')).toBe(false)
    expect(isJusciteResearchWorkspace('~/.juscite/document-workspace')).toBe(false)
    expect(isInternalTemporaryWorkspace('~/.juscite/document-workspace')).toBe(true)
    expect(isInternalTemporaryWorkspace('/Users/test/.juscite/document-workspace')).toBe(true)
    expect(normalizeWorkspaceRoot('/Users/test/.juscite/document-workspace')).toBe('')
  })
})
