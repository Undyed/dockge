import { AgentSocketHandler } from "../agent-socket-handler";
import { DockgeServer } from "../dockge-server";
import { callbackError, callbackResult, checkLogin, DockgeSocket, ValidationError } from "../util-server";
import { AgentSocket } from "../../common/agent-socket";
import { log } from "../log";
import fs from "fs/promises";
import type { Stats } from "fs";
import path from "path";
import { resolveInside } from "../utils/safe-path";

export class FileSocketHandler extends AgentSocketHandler {
    create(socket: DockgeSocket, server: DockgeServer, agentSocket: AgentSocket) {
        const stacksRoot = path.resolve(server.stacksDir);

        // Both helpers follow symlinks: a link inside the stacks directory must
        // not be usable to read or write files outside of it.
        const resolveStackDir = async (stackName: string) => {
            try {
                return await resolveInside(stacksRoot, stackName, "Invalid stack name");
            } catch {
                throw new ValidationError("Invalid stack name");
            }
        };

        const resolveStackFilePath = async (stackDir: string, filePath: string) => {
            try {
                return await resolveInside(stackDir, filePath, "Invalid file path");
            } catch {
                throw new ValidationError("Invalid file path");
            }
        };

        // Read custom file
        agentSocket.on("readCustomFile", async (stackName: unknown, filePath: unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof stackName !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }
                if (typeof filePath !== "string") {
                    throw new ValidationError("File path must be a string");
                }

                const stackDir = await resolveStackDir(stackName);
                const resolvedPath = await resolveStackFilePath(stackDir, filePath);

                // Check if file exists and get stats
                let stats: Stats;
                try {
                    stats = await fs.stat(resolvedPath);
                } catch (e) {
                    throw new ValidationError("File does not exist");
                }

                // Read file content
                const content = await fs.readFile(resolvedPath, "utf-8");

                callbackResult({
                    ok: true,
                    content,
                    filePath,
                    size: stats.size,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // Save custom file
        agentSocket.on("saveCustomFile", async (stackName: unknown, filePath: unknown, content: unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof stackName !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }
                if (typeof filePath !== "string") {
                    throw new ValidationError("File path must be a string");
                }
                if (typeof content !== "string") {
                    throw new ValidationError("Content must be a string");
                }

                const stackDir = await resolveStackDir(stackName);
                const resolvedPath = await resolveStackFilePath(stackDir, filePath);

                // Write file content
                await fs.writeFile(resolvedPath, content, "utf-8");

                callbackResult({
                    ok: true,
                    msg: "File saved",
                    msgi18n: true,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // List files in stack directory
        agentSocket.on("listStackFiles", async (stackName: unknown, callback) => {
            try {
                log.debug("file-socket-handler", `listStackFiles called for stack: ${stackName}`);
                checkLogin(socket);

                if (typeof stackName !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }

                const stackDir = await resolveStackDir(stackName);
                log.debug("file-socket-handler", `Stack directory: ${stackDir}`);

                // Check if directory exists
                try {
                    await fs.access(stackDir);
                } catch (e) {
                    log.debug("file-socket-handler", `Stack directory does not exist: ${stackDir}`);
                    return callbackResult({
                        ok: true,
                        exists: false,
                        files: [],
                    }, callback);
                }

                // Read directory contents
                const files = await fs.readdir(stackDir);
                log.debug("file-socket-handler", `Found ${files.length} items in directory`);

                // Filter text files and get file info
                const fileList = [];
                for (const file of files) {
                    const filePath = path.join(stackDir, file);
                    const stats = await fs.stat(filePath);

                    if (stats.isFile()) {
                        fileList.push({
                            name: file,
                            size: stats.size,
                            modified: stats.mtime,
                        });
                    }
                }

                log.debug("file-socket-handler", `Returning ${fileList.length} files`);
                callbackResult({
                    ok: true,
                    exists: true,
                    files: fileList,
                }, callback);
            } catch (e) {
                log.error("file-socket-handler", "listStackFiles error: " + (e instanceof Error ? e.message : String(e)));
                callbackError(e, callback);
            }
        });

        // Delete custom file
        agentSocket.on("deleteCustomFile", async (stackName: unknown, filePath: unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof stackName !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }
                if (typeof filePath !== "string") {
                    throw new ValidationError("File path must be a string");
                }

                const stackDir = await resolveStackDir(stackName);
                const resolvedPath = await resolveStackFilePath(stackDir, filePath);

                // Check if file exists
                try {
                    await fs.access(resolvedPath);
                } catch (e) {
                    throw new ValidationError("File does not exist");
                }

                // Delete file
                await fs.unlink(resolvedPath);

                callbackResult({
                    ok: true,
                    msg: "File deleted",
                    msgi18n: true,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });
    }
}
