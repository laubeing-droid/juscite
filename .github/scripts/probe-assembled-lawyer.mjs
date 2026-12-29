// Pre-installer diagnosis only. Installed gates always require the NSIS uninstaller.
import { exerciseLawyer } from './probe-installed-lawyer.mjs'
await exerciseLawyer(process.argv[2], 'ci-logs/lawyer')
