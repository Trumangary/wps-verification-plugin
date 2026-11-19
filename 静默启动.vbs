' ============================================================
'  WPS 校对助手 —— 静默启动（双击后不出现任何窗口）
'  作用：在后台启动「随 Word 启停」宿主；Word 打开时自动拉起校验服务。
'  纯 ASCII，路径自动解析，可直接双击或固定到任务栏。
' ============================================================
Option Explicit

Dim fso, sh, dir, node, host, base, sub_

Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")

dir = fso.GetParentFolderName(WScript.ScriptFullName)

' 1) 首选工作区自带 Node 运行时
node = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.workbuddy\binaries\node\versions\22.22.2-6\node.exe"
If Not fso.FileExists(node) Then
  ' 2) 任意版本目录
  base = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.workbuddy\binaries\node\versions"
  If fso.FolderExists(base) Then
    For Each sub_ In fso.GetFolder(base).SubFolders
      If fso.FileExists(sub_.Path & "\node.exe") Then node = sub_.Path & "\node.exe"
    Next
  End If
End If

host = dir & "\local-service\host.js"

If Not fso.FileExists(node) Then
  MsgBox "未找到 Node.js 运行时，无法启动后台服务。" & vbCrLf & vbCrLf & _
         "请重新运行 一键启动.cmd，或确认以下路径存在：" & vbCrLf & node, 16, "WPS 校对助手"
  WScript.Quit 1
End If

' 0 = 完全不显示窗口；False = 不等待退出
sh.Run """" & node & """ """ & host & """", 0, False
