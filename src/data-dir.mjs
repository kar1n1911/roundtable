import {homedir} from 'node:os'
import {join} from 'node:path'

// Shared by the public and dev installs. Evaluated per call, and kept free of other
// imports, so loading a module never fixes the directory before a test changes HOME.
export const dataDir=()=>join(homedir(),'.orca-roundtable')
