# Copy to env.local.ps1 (same folder) and fill in the paths for this machine. env.local.ps1 is git-ignored.
# Dot-sourced by tools\env.ps1 after the repository-derived defaults are set; anything set here wins.
$programs = '<folder that holds your test tools>'

# test roots (put them on a drive with tens of GB free)
$env:JUSCITE_PROBE_DATA_ROOT = Join-Path $programs 'juscite-tests'
$env:JUSCITE_PROBE_STAGE_ROOT = $programs
$env:JUSCITE_PROBE_LAYOUT_HOME = Join-Path $programs 'juscite-verify-layout'

# optional external tools; leave out the lines for tools that are not installed on this machine
$env:JUSCITE_PANDOC = '<pandoc.exe>'
$env:JUSCITE_PDF_GS = '<gswin64c.exe>'
$env:JUSCITE_PDF_ICC = '<srgb.icc>'
$env:JUSCITE_PDF_JAVA = '<java.exe>'
$env:JUSCITE_VERAPDF_HOME = '<veraPDF folder>'
$env:JUSCITE_PROBE_REAL_PDFA = '1'      # set only when the four PDF/A tools above are present
$env:JUSCITE_SOFFICE = '<soffice.com>'

# workspace tools dir (asar, unzipper, rcedit); default is the ".tools" folder next to the repository
# $env:JUSCITE_TOOLS_ROOT = '<tools folder>'

# construction records and external test materials that live outside the repository.
# A few suite sections read them; without the variables those sections stop with a message naming the variable.
# $env:JUSCITE_PLAN_ROOT = '<construction package root>'
# $env:JUSCITE_SPEECH_TEST_ARCHIVE = '<speech model tar.gz used by the W06 sections>'
# $env:JUSCITE_BGE_M3_FIXTURE_DIR = '<folder holding tokenizer.json and memory-dense-probe.json>'
# $env:JUSCITE_GERMAN_SKILLS_SRC = '<german cash-flow skills folder>'
# $env:JUSCITE_ASSISTANT_WORKFLOWS_SRC = '<assistant-workflows folder>'
# $env:JUSCITE_TABULAR_WORKFLOWS_SRC = '<assistant-workflows folder that holds extract-key-terms>'
# $env:JUSCITE_W114_ACCEPT_JSON = '<P13-W114 acceptance json; optional>'

# extra node packages that some probes need (append to NODE_PATH with ';')
# $env:NODE_PATH = '<extra node_modules>;' + $env:NODE_PATH
