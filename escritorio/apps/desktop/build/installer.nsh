; Abajur (code name Escritorio): custom behaviour of the NSIS installer and uninstaller (task O4-IN-02.1).
; Included by electron-builder through `nsis.include` (apps/desktop/electron-builder.config.ts) in the header of BOTH
; makensis passes: the uninstaller pass (BUILD_UNINSTALLER defined, almost everything below) and the installer pass
; (only customFiles_x64). Template read: app-builder-lib 26.18.0 templates/nsis/installSection.nsh, uninstaller.nsh,
; include/installer.nsh, include/extractAppPackage.nsh and include/installUtil.nsh.
;
; Installer pass (O4-IN-02, after the 2026-10-28 incident of the installed smoke):
;   customFiles_x64  inserted by the template's install section right after the files are extracted and BEFORE
;                    addStartMenuLink / addDesktopLink. With `--escritorio-no-shortcuts` on the command line it sets
;                    the template's $keepShortcuts to "true": on a fresh install there is no shortcut under an obsolete
;                    name to move, so both macros create NOTHING (no Desktop and no Start menu shortcut). Used by
;                    scripts/smoke-installed.ts, which must never put a shortcut on the user's real Desktop or Start
;                    menu. Without the switch the template behaves exactly as before.
;
; Where each macro runs (uninstaller.nsh):
;   customUnInit     end of un.onInit, AFTER the template's own checks. With oneClick the template calls `SetSilent
;                    silent` there even for an interactive uninstall, so ${Silent} cannot tell "/S on the command line"
;                    from "the user double-clicked"; this macro reads /S itself (escritorioSilent).
;   customUnInstall  first thing of the uninstall section after the app-running check and setLinkVars, BEFORE
;                    customRemoveFiles / RMDir /r $INSTDIR: the app executable still exists, so it can remove the hooks.
;   (customRemoveFiles is NOT defined: the template's atomic rename + RMDir of $INSTDIR stays as is.)
;
; Behaviour:
;   * Update (the new installer runs the old uninstaller with `/S /KEEP_APP_DATA --updated`, installUtil.nsh): neither
;     hooks nor data are touched. Both ${isUpdated} and /KEEP_APP_DATA count as an update (an installer started with
;     --delete-app-data passes --delete-app-data instead of --updated, but still /KEEP_APP_DATA).
;   * Real uninstall: `"$INSTDIR\<exe>" --escritorio-uninstall-hooks` (ExecWait; the app opens no window in that mode,
;     src/main/hooks-config/uninstall-mode.ts) BEFORE any file is removed. Exit code 0 = removed or nothing to remove;
;     anything else = failure: interactive -> MessageBox (default NO = abort); /S -> abort with exit code 2. A hook
;     pointing at deleted executables is never left behind silently. Then it waits (at most ~10 s) until no process
;     of that run still maps the exe, so RMDir /r $INSTDIR does not leave it behind (un.escritorioWaitAppExit).
;   * Data (%LOCALAPPDATA%\Escritorio, %APPDATA%\Escritorio and, since USO-01, %USERPROFILE%\.abajur = spool, control and
;     diag of the hooks; runbook §11.10): interactive -> MessageBox YES/NO,
;     default NO; /S -> never deleted. After deleting, no *.db, *.db-wal, *.db-shm nor *.bak-v* may remain.
;   * The deletion function is the SAME in both flavours; only where the roots and the confirmation come from differs:
;       release: local root = environment variable LOCALAPPDATA (what resolveControlDataDir of the app uses), profile
;                root = shell folder $APPDATA (current user); confirmation = the MessageBox only.
;       test   : (compile time, APP_ID app.escritorio.desktop.test) the roots come from ESCRITORIO_TEST_UNINSTALL_DATA_ROOT
;                (<root>\local\Escritorio, <root>\roaming\Escritorio and <root>\home\.abajur), which must be an existing folder inside
;                $TEMP, else nothing is deleted; confirmation = the MessageBox, or `--escritorio-test-delete-data` on the
;                command line of a silent uninstall. The test build has NO code path to the real folders.
;   * Test build only: before removing hooks, CLAUDE_CONFIG_DIR and LOCALAPPDATA must both point inside $TEMP (the
;     isolated smoke); otherwise the uninstall aborts (exit code 3) so a test uninstall never edits the real
;     ~/.claude/settings.json nor writes a backup into the real %LOCALAPPDATA%\Escritorio.
; Exit codes added here (silent): 2 = hooks not removed; 3 = test build without isolated environment; 4 = data
; deletion confirmed but database files were left behind. In those cases the app files are NOT removed.

!include LogicLib.nsh
!include FileFunc.nsh

!if "${APP_ID}" S== "app.escritorio.desktop.test"
  !define ESCRITORIO_TEST_BUILD
!else if "${APP_ID}" S!= "app.escritorio.desktop"
  !error "installer.nsh: unexpected APP_ID ${APP_ID} (expected app.escritorio.desktop or app.escritorio.desktop.test)"
!endif

!define ESCRITORIO_DATA_DIR_NAME "Escritorio"
!define ESCRITORIO_HOOKS_DIR_NAME ".abajur"

!ifndef BUILD_UNINSTALLER
; See the header. $keepShortcuts is the template's own variable (installSection.nsh), declared before this macro is
; inserted; $R9 is the scratch register of the template's flag macros and is restored.
!macro customFiles_x64
  Push $R9
  ${StdUtils.TestParameter} $R9 "escritorio-no-shortcuts"
  ${If} $R9 == "true"
    StrCpy $keepShortcuts "true"
    DetailPrint "Instalação sem atalhos (--escritorio-no-shortcuts)."
  ${EndIf}
  Pop $R9
!macroend
!endif

!ifdef BUILD_UNINSTALLER

Var escritorioSilent   ; "1" when /S is on the command line
Var escritorioUpdate   ; "1" for the uninstall that an update runs
Var escritorioArg      ; input of the helper functions
Var escritorioOut      ; output of the helper functions ("1" / "0")
Var escritorioLocalDir
Var escritorioProfileDir
Var escritorioHooksDir     ; %USERPROFILE%\.abajur: spool, control and diag of the hooks (USO-01); "" = do not touch

!macro customUnInit
  StrCpy $escritorioSilent "0"
  StrCpy $escritorioUpdate "0"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/S" $R1
  ${IfNot} ${Errors}
    StrCpy $escritorioSilent "1"
  ${EndIf}
  ${If} ${isUpdated}
    StrCpy $escritorioUpdate "1"
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/KEEP_APP_DATA" $R1
  ${IfNot} ${Errors}
    StrCpy $escritorioUpdate "1"
  ${EndIf}
!macroend

; $escritorioArg = path. $escritorioOut = "1" when it looks like an absolute local path (X:\...), else "0".
Function un.escritorioIsAbsoluteLocal
  StrCpy $escritorioOut "0"
  StrLen $R1 $escritorioArg
  ${If} $R1 >= 4
    StrCpy $R2 $escritorioArg 2 1
    ${If} $R2 == ":\"
      StrCpy $escritorioOut "1"
    ${EndIf}
  ${EndIf}
FunctionEnd

; $escritorioArg = folder. $escritorioOut = "1" when it is an absolute local path whose last component is Escritorio.
Function un.escritorioIsDataDir
  Call un.escritorioIsAbsoluteLocal
  ${If} $escritorioOut == "1"
    ${GetFileName} $escritorioArg $R3
    ${If} $R3 != "${ESCRITORIO_DATA_DIR_NAME}"
      StrCpy $escritorioOut "0"
    ${EndIf}
  ${EndIf}
FunctionEnd

; $escritorioArg = folder. $escritorioOut = "1" when it is an absolute local path whose last component is .abajur.
Function un.escritorioIsHooksDir
  Call un.escritorioIsAbsoluteLocal
  ${If} $escritorioOut == "1"
    ${GetFileName} $escritorioArg $R3
    ${If} $R3 != "${ESCRITORIO_HOOKS_DIR_NAME}"
      StrCpy $escritorioOut "0"
    ${EndIf}
  ${EndIf}
FunctionEnd

!ifdef ESCRITORIO_TEST_BUILD
; $escritorioArg = existing folder. $escritorioOut = "1" when it is strictly inside $TEMP (full and long paths,
; case-insensitive), else "0". A folder that does not exist is never "inside".
Function un.escritorioIsInsideTemp
  StrCpy $escritorioOut "0"
  ${If} $escritorioArg != ""
    ClearErrors
    GetFullPathName $R1 $escritorioArg
    GetFullPathName $R2 $TEMP
    ${IfNot} ${Errors}
    ${AndIf} $R1 != ""
    ${AndIf} $R2 != ""
      System::Call 'kernel32::GetLongPathNameW(w R1, w .R3, i ${NSIS_MAX_STRLEN}) i .R5'
      ${If} $R5 > 0
        StrCpy $R1 $R3
      ${EndIf}
      System::Call 'kernel32::GetLongPathNameW(w R2, w .R3, i ${NSIS_MAX_STRLEN}) i .R5'
      ${If} $R5 > 0
        StrCpy $R2 $R3
      ${EndIf}
      StrCpy $R3 $R2 1 -1
      ${If} $R3 == "\"
        StrCpy $R2 $R2 -1
      ${EndIf}
      StrLen $R4 $R2
      StrCpy $R3 $R1 $R4
      StrCpy $R5 $R1 1 $R4
      StrLen $R6 $R1
      IntOp $R4 $R4 + 1
      ${If} $R3 == $R2
      ${AndIf} $R5 == "\"
      ${AndIf} $R6 > $R4
        StrCpy $escritorioOut "1"
      ${EndIf}
    ${EndIf}
  ${EndIf}
FunctionEnd

; Test build: CLAUDE_CONFIG_DIR and LOCALAPPDATA must be inside $TEMP before the app is asked to remove hooks.
Function un.escritorioRequireIsolatedEnvironment
  ReadEnvStr $escritorioArg CLAUDE_CONFIG_DIR
  Call un.escritorioIsInsideTemp
  StrCpy $R7 $escritorioOut
  ReadEnvStr $escritorioArg LOCALAPPDATA
  Call un.escritorioIsInsideTemp
  ${If} $R7 != "1"
  ${OrIf} $escritorioOut != "1"
    DetailPrint "Abajur Teste: CLAUDE_CONFIG_DIR e LOCALAPPDATA precisam apontar para pastas dentro de $TEMP."
    ${If} $escritorioSilent != "1"
      MessageBox MB_OK|MB_ICONSTOP "Este é o build de TESTE do Abajur.$\r$\n$\r$\nA desinstalação só roda com CLAUDE_CONFIG_DIR e LOCALAPPDATA apontando para pastas temporárias (dentro de $TEMP), para nunca tocar no settings.json real do Claude Code nem nos dados reais.$\r$\n$\r$\nNada foi alterado."
    ${EndIf}
    SetErrorLevel 3
    Quit
  ${EndIf}
FunctionEnd
!endif

; After the `--escritorio-uninstall-hooks` run: Electron helper processes of that run (crashpad, GPU, utility) can
; outlive its main process for a moment and keep "<exe>" mapped, and RMDir /r $INSTDIR would then leave the exe behind
; (seen in the installed smoke, O4-IN-02). Waits, at most ~10 s, until no process runs "$INSTDIR\<exe>". Exact path on
; purpose: the in-place uninstaller (`_?=`), which also lives in $INSTDIR, is not matched. Same PowerShell test as the
; template's FIND_PROCESS (include/allowOnlyOneInstallerInstance.nsh); without PowerShell, a fixed 2 s grace period.
Function un.escritorioWaitAppExit
  Push $R8
  Push $R9
  StrCpy $R8 0
  escritorio_wait_loop:
    nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -C "if ((Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and $$_.Path -eq '$INSTDIR\${PRODUCT_FILENAME}.exe'}).Count -gt 0) { exit 0 } else { exit 1 }"`
    Pop $R9
    ${If} $R9 == "1"
      Goto escritorio_wait_done
    ${EndIf}
    ${If} $R9 != "0"
      Sleep 2000
      Goto escritorio_wait_done
    ${EndIf}
    IntOp $R8 $R8 + 1
    ${If} $R8 >= 20
      DetailPrint "O Abajur ainda tem processos abertos; a desinstalação continua."
      Goto escritorio_wait_done
    ${EndIf}
    Sleep 500
    Goto escritorio_wait_loop
  escritorio_wait_done:
  Pop $R9
  Pop $R8
FunctionEnd

; Runs the app in its uninstall mode (no window, no database) BEFORE any file is removed.
Function un.escritorioRemoveHooks
  DetailPrint "Removendo os hooks do Abajur do settings.json do Claude Code..."
  ClearErrors
  ; ${APP_EXECUTABLE_FILENAME} of common.nsh is defined after this header; PRODUCT_FILENAME comes from the command line.
  ExecWait '"$INSTDIR\${PRODUCT_FILENAME}.exe" --escritorio-uninstall-hooks' $R0
  ${If} ${Errors}
    StrCpy $R0 "nao executou"
  ${EndIf}
  Call un.escritorioWaitAppExit
  ${If} $R0 == "0"
    DetailPrint "Hooks do Abajur removidos (ou nada a remover)."
  ${Else}
    DetailPrint "Falha ao remover os hooks do Abajur (código $R0)."
    ${If} $escritorioSilent == "1"
      SetErrorLevel 2
      Quit
    ${EndIf}
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Não foi possível remover os hooks do Abajur do settings.json do Claude Code (código $R0).$\r$\n$\r$\nSe você continuar, os hooks ficam no settings.json apontando para programas que serão apagados, e o Claude Code pode mostrar erros até que você os remova à mão (o arquivo não foi alterado).$\r$\n$\r$\nContinuar a desinstalação mesmo assim?" IDYES escritorio_hooks_continue
    SetErrorLevel 2
    Quit
    escritorio_hooks_continue:
  ${EndIf}
FunctionEnd

; Deletes $escritorioLocalDir and $escritorioProfileDir (both already validated by un.escritorioIsDataDir).
; The SAME function in both flavours. $escritorioOut = "1" when database files were left behind.
Function un.escritorioDeleteData
  DetailPrint "Apagando os dados do Abajur..."
  ; Database, WAL/SHM and the migration backups (glob: escritorio.db.bak-v<version>-<date>), then the whole folder
  ; (spool, backups of settings.json, control key and state, transcripts, logs).
  Delete "$escritorioLocalDir\escritorio.db"
  Delete "$escritorioLocalDir\escritorio.db-wal"
  Delete "$escritorioLocalDir\escritorio.db-shm"
  Delete "$escritorioLocalDir\escritorio.db.bak-v*"
  RMDir /r "$escritorioLocalDir"
  RMDir /r "$escritorioProfileDir"
  ; USO-01: spool, control (ctl.key, ctl.key.sealed) and diag of the hooks live in %USERPROFILE%\.abajur. The variable is
  ; empty when the guard in un.escritorioMaybeDeleteData refused the folder (wrong name or a junction/symlink).
  ${If} $escritorioHooksDir != ""
    RMDir /r "$escritorioHooksDir"
  ${EndIf}
  StrCpy $escritorioOut "0"
  ${If} ${FileExists} "$escritorioLocalDir\*.db"
  ${OrIf} ${FileExists} "$escritorioLocalDir\*.db-wal"
  ${OrIf} ${FileExists} "$escritorioLocalDir\*.db-shm"
  ${OrIf} ${FileExists} "$escritorioLocalDir\*.bak-v*"
    StrCpy $escritorioOut "1"
  ${EndIf}
FunctionEnd

; Decides the roots and the confirmation, then calls un.escritorioDeleteData.
Function un.escritorioMaybeDeleteData
  !ifdef ESCRITORIO_TEST_BUILD
    ReadEnvStr $escritorioArg ESCRITORIO_TEST_UNINSTALL_DATA_ROOT
    Call un.escritorioIsInsideTemp
    ${If} $escritorioOut != "1"
      DetailPrint "Abajur Teste: ESCRITORIO_TEST_UNINSTALL_DATA_ROOT ausente ou fora de $TEMP; nenhum dado apagado."
      Return
    ${EndIf}
    GetFullPathName $R0 $escritorioArg
    StrCpy $escritorioLocalDir "$R0\local\${ESCRITORIO_DATA_DIR_NAME}"
    StrCpy $escritorioProfileDir "$R0\roaming\${ESCRITORIO_DATA_DIR_NAME}"
    StrCpy $escritorioHooksDir "$R0\home\${ESCRITORIO_HOOKS_DIR_NAME}"
  !else
    ReadEnvStr $R0 LOCALAPPDATA
    StrCpy $escritorioLocalDir "$R0\${ESCRITORIO_DATA_DIR_NAME}"
    SetShellVarContext current
    StrCpy $escritorioProfileDir "$APPDATA\${ESCRITORIO_DATA_DIR_NAME}"
    ; USERPROFILE is what os.homedir() of the app (and of the hook) uses to build %USERPROFILE%\.abajur.
    ReadEnvStr $R0 USERPROFILE
    StrCpy $escritorioHooksDir "$R0\${ESCRITORIO_HOOKS_DIR_NAME}"
  !endif
  ; Guard: an empty or non-absolute root deletes nothing (neither folder).
  StrCpy $escritorioArg $escritorioLocalDir
  Call un.escritorioIsDataDir
  StrCpy $R7 $escritorioOut
  StrCpy $escritorioArg $escritorioProfileDir
  Call un.escritorioIsDataDir
  ${If} $R7 != "1"
  ${OrIf} $escritorioOut != "1"
    DetailPrint "Pasta de dados inválida; nenhum dado apagado."
    Return
  ${EndIf}
  ; The hooks folder (.abajur) has its own guard: absolute path whose last component is .abajur and NOT a reparse point
  ; (junction/symlink, attribute 0x400: RMDir /r must never be pointed through a link). If refused, only that folder is
  ; skipped; the other two are still handled. A missing folder (attributes -1) is harmless.
  StrCpy $escritorioArg $escritorioHooksDir
  Call un.escritorioIsHooksDir
  ${If} $escritorioOut != "1"
    StrCpy $escritorioHooksDir ""
    DetailPrint "Pasta dos hooks (.abajur) inválida; ela não será apagada."
  ${Else}
    StrCpy $R0 $escritorioHooksDir
    System::Call 'kernel32::GetFileAttributesW(w R0) i .R1'
    ${If} $R1 != -1
      IntOp $R2 $R1 & 0x400
      ${If} $R2 != 0
        StrCpy $escritorioHooksDir ""
        DetailPrint "A pasta dos hooks (.abajur) é um link; ela não será apagada."
      ${EndIf}
    ${EndIf}
  ${EndIf}

  ${If} $escritorioSilent == "1"
    !ifdef ESCRITORIO_TEST_BUILD
      ${GetParameters} $R0
      ClearErrors
      ${GetOptions} $R0 "--escritorio-test-delete-data" $R1
      ${If} ${Errors}
        DetailPrint "Desinstalação silenciosa: dados preservados."
        Return
      ${EndIf}
    !else
      ; A silent uninstall never deletes personal data.
      DetailPrint "Desinstalação silenciosa: dados preservados."
      Return
    !endif
  ${Else}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Apagar também os seus dados do Abajur?$\r$\n$\r$\nSe você escolher Sim, serão apagados para sempre:$\r$\n$\r$\n$escritorioLocalDir$\r$\n   o banco (escritorio.db, escritorio.db-wal, escritorio.db-shm) e os backups do banco (escritorio.db.bak-v*), o spool dos hooks, os backups do settings.json do Claude Code, a chave e o estado do controle, os transcripts e os logs$\r$\n$\r$\n$escritorioProfileDir$\r$\n   o perfil do aplicativo (preferências e armazenamento da janela)$\r$\n$\r$\n$escritorioHooksDir$\r$\n   o spool, a chave do controle e o diagnóstico dos hooks$\r$\n$\r$\nEscolha Não (padrão) para manter os dados: uma nova instalação do Abajur volta a usá-los." IDYES escritorio_delete_confirmed
    DetailPrint "Dados do Abajur preservados."
    Return
    escritorio_delete_confirmed:
  ${EndIf}

  Call un.escritorioDeleteData
  ${If} $escritorioOut == "1"
    DetailPrint "Sobraram arquivos do banco em $escritorioLocalDir."
    ${If} $escritorioSilent == "1"
      SetErrorLevel 4
      Quit
    ${EndIf}
    MessageBox MB_OK|MB_ICONEXCLAMATION "Alguns arquivos do banco não puderam ser apagados (outro programa pode estar com eles abertos):$\r$\n$\r$\n$escritorioLocalDir$\r$\n$\r$\nApague a pasta à mão depois de fechar o programa."
  ${Else}
    DetailPrint "Dados do Abajur apagados."
  ${EndIf}
FunctionEnd

!macro customUnInstall
  ${If} $escritorioUpdate == "1"
    DetailPrint "Atualização: hooks e dados do Abajur preservados."
  ${Else}
    !ifdef ESCRITORIO_TEST_BUILD
      Call un.escritorioRequireIsolatedEnvironment
    !endif
    Call un.escritorioRemoveHooks
    Call un.escritorioMaybeDeleteData
  ${EndIf}
!macroend

!endif ; BUILD_UNINSTALLER
