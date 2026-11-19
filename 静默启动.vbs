' ============================================================
'  WPS Proofreader - silent launcher (no window at all)
'  Registers autostart when possible, then starts the hidden host.
'  The host keeps the local service alive so Word can load the
'  "Proofreader" ribbon tab at any time.
'  Double-click this file, or pin it to the taskbar.
' ============================================================
Option Explicit

Dim fso, sh, dir, node, host, reg, base, sub_, cmd

Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")

dir = fso.GetParentFolderName(WScript.ScriptFullName)

' 1) preferred: bundled Node runtime in the workspace
node = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.workbuddy\binaries\node\versions\22.22.2-6\node.exe"
If Not fso.FileExists(node) Then
  ' 2) fallback: scan any version folder
  base = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.workbuddy\binaries\node\versions"
  If fso.FolderExists(base) Then
    For Each sub_ In fso.GetFolder(base).SubFolders
      If fso.FileExists(sub_.Path & "\node.exe") Then node = sub_.Path & "\node.exe"
    Next
  End If
End If

If Not fso.FileExists(node) Then
  MsgBox "Node.js runtime not found. Please run the launcher .cmd first." & vbCrLf & vbCrLf & _
         "Expected path:" & vbCrLf & node, 16, "WPS Proofreader"
  WScript.Quit 1
End If

reg = dir & "\deploy\register-host.js"
host = dir & "\local-service\host.js"

If fso.FileExists(reg) Then
  cmd = """" & node & """ """ & reg & """ --now"
Else
  cmd = """" & node & """ """ & host & """"
End If

' window style 0 = fully hidden; False = do not wait
sh.Run cmd, 0, False
