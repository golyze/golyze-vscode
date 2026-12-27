# Several folders

Each workspace folder has a golyze of its own, with its own [`golyze.path`](../README.md#settings). When folders are nested, a module belongs to the innermost one that contains its root.

## Modules of one go.work

Open the directory of the `go.work` as one folder. When its modules are open as separate folders, a finding that depends on a change in another module is updated only after you save that change.

## When you add a folder

golyze [can run code of a repository](../README.md#trust), so the extension asks before it starts golyze in a folder that you add to a window with several.

- It does not ask when the folder lies in one that golyze already serves, unless the folder is a symbolic link that leads out of that one.
- When you add the second folder, or change which one is first, VS Code restarts its extensions, and only its own question about trust applies.

To be asked again about an added folder, run the command "golyze: Restart Language Server".

## When a folder does not exist

It has no golyze. Run "golyze: Restart Language Server" once you have created it.
