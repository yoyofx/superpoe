local M = {}
local installed = false

function M.install()
	if installed then return end
	local importTab = common.classes.ImportTab
	local refresh = importTab.RefreshBuildPlannerSets
	importTab.RefreshBuildPlannerSets = function(self, ...)
		-- During construction PoB still points at the previous build's tabs.
		-- A failed load can leave their export dropdowns without a first entry.
		-- SyncLoadouts refreshes the controls again once the new tabs are ready.
		local build = self.build
		if build.importTab ~= self then return end
		if not (build.treeTab and build.treeTab.specList and build.treeTab.specList[1]) then return end
		if not (build.skillsTab and build.skillsTab.skillSetOrderList and build.skillsTab.skillSetOrderList[1]) then return end
		if not (build.itemsTab and build.itemsTab.itemSetOrderList and build.itemsTab.itemSetOrderList[1]) then return end
		return refresh(self, ...)
	end

	local treeTab = common.classes.TreeTab
	local loadTree = treeTab.Load
	treeTab.Load = function(self, xml, ...)
		-- The desktop popup is invisible in headless mode. Report the error
		-- before PoB clears specList, so callers cannot get a stale calculation.
		if xml.elem == "Tree" then
			for _, node in ipairs(xml) do
				if type(node) == "table" and node.elem == "Spec" then
					local version = node.attrib and node.attrib.treeVersion
					if version and not treeVersions[version] then
						launch:ShowErrMsg("不支持的天赋树版本 %s", version == "" and "(空)" or version)
						return true
					end
				end
			end
		end
		return loadTree(self, xml, ...)
	end
	installed = true
end

return M
