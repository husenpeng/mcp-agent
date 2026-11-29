import { describe, expect, it } from 'vitest'
import { withoutHarnessSession, withoutReleaseSettings } from '../scripts/development-environment.ts'

describe('development environment projection', () => {
  it('drops packaging identity, update policy, signing, and download settings', () => {
    const projected = withoutReleaseSettings({
      PATH: 'build-tools',
      TOMATO_HOME: '/tmp/home',
      TOMATO_DESKTOP_NPM_REGISTRY: 'https://registry.example',
      TOMATO_DESKTOP_APP_ID: 'vip.tomatoai.desktop',
      TOMATO_DESKTOP_AUTO_UPDATE_ENV: 'test',
      TOMATO_DESKTOP_AUTH_SERVICE_URL: 'http://localhost:8020',
      TOMATO_DESKTOP_TOMATO_WEB_URL: 'http://localhost:3000',
      TOMATO_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://policy.example',
      TOMATO_DESKTOP_MANDATORY_UPDATE_CONFIG: '{}',
      TOMATO_DESKTOP_MACOS_PACK_CONCURRENCY: '4',
      TOMATO_DESKTOP_WINDOWS_COMPRESSION_LEVEL: '3',
      TOMATO_DESKTOP_UNSIGNED: '1',
      TOMATO_DESKTOP_UPDATE_CHANNEL: 'latest',
      APPLE_ID: 'person@example.com',
      CSC_LINK: 'certificate.p12',
      DOWNLOAD_TEST_ORIGIN: 'https://downloads.example',
    })
    expect(projected).toEqual({
      PATH: 'build-tools',
      TOMATO_HOME: '/tmp/home',
      TOMATO_DESKTOP_NPM_REGISTRY: 'https://registry.example',
    })
  })
})

describe('launcher environment without the launching shell', () => {
  const harnessSession = {
    TOMATO_HOME: '/real/home',
    TOMATO_INSTALL_DIR: '/installed',
    TOMATO_NODE_EXECUTABLE: '/runtime/node',
    TOMATO_PROFILE: 'desktop',
    TOMATO_PROFILE_DIR: '/real/home/profiles/desktop',
    TOMATO_SESSION_ID: 'session-1',
    TOMATO_SHELL: 'bash',
    TOMATO_WEB_URL: 'http://127.0.0.1:43110',
  }

  it('removes ELECTRON_RUN_AS_NODE outside a Harness-managed shell and keeps every other variable', () => {
    const projected = withoutHarnessSession({
      PATH: 'tools', ELECTRON_RUN_AS_NODE: '1', TOMATO_HOME: '/explicit/home', TOMATO_WEB_URL: 'http://127.0.0.1:3081',
    })
    expect(projected.dropped).toEqual(['ELECTRON_RUN_AS_NODE'])
    expect(projected.environment).toEqual({ PATH: 'tools', TOMATO_HOME: '/explicit/home', TOMATO_WEB_URL: 'http://127.0.0.1:3081' })
  })

  it('removes the session variables a Harness-managed shell exports', () => {
    const projected = withoutHarnessSession({ PATH: 'tools', ...harnessSession, ELECTRON_RUN_AS_NODE: '1' })
    expect(projected.dropped).toEqual([
      'ELECTRON_RUN_AS_NODE', 'TOMATO_HOME', 'TOMATO_INSTALL_DIR', 'TOMATO_NODE_EXECUTABLE', 'TOMATO_PROFILE',
      'TOMATO_PROFILE_DIR', 'TOMATO_SESSION_ID', 'TOMATO_SHELL', 'TOMATO_WEB_URL',
    ])
    expect(projected.environment).toEqual({ PATH: 'tools' })
  })

  it('keeps NODE_OPTIONS and every TOMATO_DESKTOP_* input of a Harness-managed shell', () => {
    const kept = {
      PATH: 'tools',
      NODE_OPTIONS: '--max-old-space-size=8192',
      TOMATO_DESKTOP_OPEN_DEVTOOLS: '0',
      TOMATO_DESKTOP_AUTH_SERVICE_URL: 'http://localhost:8003',
      TOMATO_DESKTOP_RENDERER_DEBUG_PORT: '9422',
      TOMATO_SUPERAGENT_DIRECTORY: '/team',
    }
    expect(withoutHarnessSession({ ...kept, TOMATO_SESSION_ID: 'session-1' })).toEqual({ environment: kept, dropped: ['TOMATO_SESSION_ID'] })
  })

  it('leaves an ordinary environment untouched, including names a Harness-managed shell loses', () => {
    const inherited = { PATH: 'tools', TOMATO_HOME: '/explicit/home', TOMATO_PROFILE: 'desktop', TOMATO_WEB_URL: 'http://127.0.0.1:3081' }
    expect(withoutHarnessSession(inherited)).toEqual({ environment: inherited, dropped: [] })
  })

  it('treats an empty TOMATO_SESSION_ID as a Harness-managed shell', () => {
    expect(withoutHarnessSession({ TOMATO_SESSION_ID: '', TOMATO_HOME: '/real/home' }).dropped).toEqual(['TOMATO_HOME', 'TOMATO_SESSION_ID'])
  })

  it('matches names case-insensitively', () => {
    const projected = withoutHarnessSession({
      electron_run_as_node: '1', Tomato_Home: '/real/home', tomato_session_id: 'session-1', Tomato_Profile_Dir: '/real/home/profiles/desktop',
    })
    expect(projected.dropped).toEqual(['Tomato_Home', 'Tomato_Profile_Dir', 'electron_run_as_node', 'tomato_session_id'])
    expect(projected.environment).toEqual({})
  })

  it('does not change the inherited environment object', () => {
    const inherited = Object.freeze({ TOMATO_SESSION_ID: 'session-1', TOMATO_HOME: '/real/home' })
    withoutHarnessSession(inherited)
    expect(inherited).toEqual({ TOMATO_SESSION_ID: 'session-1', TOMATO_HOME: '/real/home' })
  })
})
