import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

// Exercise actual action contracts and queue assembly without a server or inference.
export async function actionFixture(t, saved = {}, soundRpc) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-action-'))
  t.after(() => {
    assert.equal(path.dirname(home), path.resolve(os.tmpdir()))
    assert(path.basename(home).startsWith('shotweave-action-'))
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  })
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ ...saved, paused: true }))
  const outfile = path.join(home, 'fixture.cjs')
  for (const script of ['enhance.py', 'repair.py', 'pose.py'])
    fs.copyFileSync(path.join('studio', script), path.join(home, script))
  await build({
    stdin: {
      contents: `
        export {invoke,imageWorker,coverImages,state} from './studio/actions'
        export {readPlans,readOverview,recentIdeas} from './studio/cover-director'
        export {coverCast} from './studio/cover-cast'
        export {moments,neighbors} from './studio/cover-frames'
        export {requestedFormats,requestedBiliRatio,coverPrompt} from './studio/publication'
        export {Publisher} from './studio/publisher'
        export {composePost,splitTags,newDraft} from './studio/publication'
        export {artVision} from './studio/art-vision'
        export {artEntry,artBindings} from './studio/art'
        export {picturePlan} from './studio/assessment'
        export {recoverImages} from './studio/image-worker'
        export {workflowView} from './studio/workflow'
        export {FairLane} from './studio/scheduling'
        export {imageTurn} from './studio/codex-image'
        export {finish} from './studio/images'
        export {withWorkspace,activeProject,cfg, switchData, findProject, dirOf, commit, jobs, audit, home, reserveData, save} from './studio/base'
        export {takeNumber,blocks,duration} from './studio/types'
        export {newTimeline,musicSpan,editMusic,planMusic,lyricLines,writeLrc,sourceLevel,sequenceFrames} from './studio/music'
        export {prepareMusicGuide,musicMix,estimateBeat} from './studio/music-media'
        export {serviceState,composeMusic,reserveGenerator,inspectAce,gpuIdle} from './studio/ace'
        export {render,inspect} from './studio/media'
        export {pump,cancel,recover,queueView} from './studio/queue'
        export {selectAudio,selectRelyric} from './studio/audio-route'
        export {songSheets} from './studio/relyrics/sheets'
        export {scanScore} from './studio/relyrics/score'
        export {anchorsFromLrc,formatDraft,suppliedDraft,singAs} from './studio/relyrics/words'
        export {writeTurn} from './studio/relyrics/codex'
        export {parseSound,soundInput,receiveSound} from './studio/sound'
        export {connectSound} from './studio/codex-sound'
        ${soundRpc ? "export {setRpc} from './studio/codex-session'" : ''}
        export {gpuLease} from './studio/lease'
        export {projectSummaries,checkedSelection} from './studio/project-manager'
        export {addMedia, choose} from './studio/queue'
        export {readHistory,storeLatent,cleanLatents,latentPath} from './studio/latent'
        export {resolveInference,inferenceArgs,comparePerformance} from './studio/inference'
        export {continuityArgs} from './studio/continuity'
        export {defaultQuality} from './studio/video'
        export {shotLook} from './studio/prompts'
        export {shelf} from './studio/base'
        export {allowance,coaching,retakeDraft,readTime,spokenText,nextRetake,takeDialogue,sameLines} from './studio/practice'
        export {sampleLuma,sampleCadence} from './studio/screening'
      `,
      resolveDir: process.cwd(),
    },
    platform: 'node',
    format: 'cjs',
    bundle: true,
    // Only the account boundary is stubbed. Never launch Codex for a Sound test.
    plugins: soundRpc
      ? [
          {
            name: 'offline-codex',
            setup(builder) {
              builder.onLoad({ filter: /[\\/]codex-session\.ts$/ }, () => ({
                contents: `
            let rpc
            export function setRpc(fn){ rpc=fn }
            export async function codexSession(feature,problem,signal,work) {
              if(feature==='lyrics'&&rpc?.writer)return work('isolated',rpc.writer,rpc.listen)
              if(feature==='image'&&rpc?.vision)return work('isolated',rpc.vision,rpc.listen)
              if(feature!=='sound'||typeof rpc!=='function') throw Error('Unexpected Codex session')
              return work('',(method,params)=>rpc(method,params,signal))
            }
          `,
                loader: 'js',
              }))
            },
          },
        ]
      : [],
    loader: { '.md': 'text' },
    outfile,
    define: { 'process.env.SHOTWEAVE_HOME': JSON.stringify(home) },
  })
  const api = createRequire(import.meta.url)(outfile)
  if (soundRpc) api.setRpc(soundRpc)
  api.switchData()
  return api
}
