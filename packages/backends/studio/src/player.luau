-- SanchoBake: the Studio backend of Sancho Engine. Plays frames baked by @sancho/core evaluate(): body parts, camera,
-- faces, price tags, props and effect parts are placed as given. No staging logic lives here.
-- Actors come from shots.py setup (workspace.ShotActors); accessories follow their limb the way StagingRig does.
local P = {}
local H = game:GetService("HttpService")
local rad, atan, tan, deg = math.rad, math.atan, math.tan, math.deg
local BODY = {"Torso", "Head", "Right Arm", "Left Arm", "Right Leg", "Left Leg"}

local S, HDR, FACES
local frames = {}
local rigs, models, tags, pool, used = {}, {}, {}, {}, {}
local whModels = {} -- warehouse prop clones by bake key
local FX

local function cfOf(a, i) return CFrame.new(a[i], a[i + 1], a[i + 2], a[i + 3], a[i + 4], a[i + 5], a[i + 6], a[i + 7], a[i + 8], a[i + 9], a[i + 10], a[i + 11]) end

function P.reset() frames = {} end
function P.load(json) for _, f in H:JSONDecode(json) do table.insert(frames, f) end return #frames end
function P.count() return #frames end

local function makeTag(actor)
	local old = FX:FindFirstChild("Tag_" .. actor) if old then old:Destroy() end
	local board = Instance.new("Part") board.Name = "Tag_" .. actor board.Anchored = true board.CanCollide = false board.CanQuery = false
	board.CanTouch = false board.CastShadow = false board.Material = Enum.Material.SmoothPlastic board.Size = Vector3.new(2.6, 1, 0.12)
	board.TopSurface = Enum.SurfaceType.Smooth board.BottomSurface = Enum.SurfaceType.Smooth board.CFrame = CFrame.new(0, -600, 0) board.Parent = FX
	local labels = {}
	for _, side in {Enum.NormalId.Front, Enum.NormalId.Back} do
		local g = Instance.new("SurfaceGui") g.Face = side g.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud g.PixelsPerStud = 110
		g.LightInfluence = 0 g.Parent = board
		local f = Instance.new("Frame") f.Size = UDim2.fromScale(1, 1) f.BorderSizePixel = 0 f.Parent = g
		local s = Instance.new("UIStroke") s.Thickness = 9 s.Color = Color3.fromRGB(40, 32, 26) s.ApplyStrokeMode = Enum.ApplyStrokeMode.Border s.Parent = f
		local l = Instance.new("TextLabel") l.Size = UDim2.fromScale(0.92, 0.84) l.Position = UDim2.fromScale(0.04, 0.08)
		l.BackgroundTransparency = 1 l.Font = Enum.Font.GothamBlack l.TextScaled = true l.Parent = f
		table.insert(labels, {f = f, l = l, g = g})
	end
	tags[actor] = {board = board, labels = labels}
end

function P.init(header, stagingRig, look)
	HDR, S = header, stagingRig
	local A = workspace:FindFirstChild("ShotActors")
	assert(A, "run shots.py setup first (workspace.ShotActors missing)")
	FX = workspace:FindFirstChild("ShotFX") or Instance.new("Folder") FX.Name = "ShotFX" FX.Parent = workspace
	for _, c in FX:GetChildren() do c:Destroy() end
	pcall(S.hideFX)
	-- scene as the old driver sets it: hidden models, the hub light preset or SanchoLook, the engine grade
	for _, n in HDR.hide do
		local m = workspace for part in string.gmatch(n, "[^%.]+") do m = m and m:FindFirstChild(part) end
		if m and m ~= workspace then m.Parent = game.ServerStorage end
	end
	if HDR.warehouse then require(game.ReplicatedStorage.Warehouse).light(HDR.whLight)
	elseif HDR.light then look.apply(HDR.light) end
	local G = HDR.grade
	if G and G.tint then
		local L = game:GetService("Lighting")
		local cc = L:FindFirstChild("ShotsGrade") or Instance.new("ColorCorrectionEffect")
		cc.Name = "ShotsGrade" cc.Parent = L cc.Enabled = true
		cc.TintColor = Color3.fromRGB(G.tint[1], G.tint[2], G.tint[3]) cc.Saturation = G.saturation cc.Contrast = G.contrast cc.Brightness = G.brightness
		local bl = L:FindFirstChild("ShotsBloom") or Instance.new("BloomEffect")
		bl.Name = "ShotsBloom" bl.Parent = L bl.Enabled = true bl.Intensity = G.bloom[1] bl.Size = G.bloom[2] bl.Threshold = G.bloom[3]
		if G.fill then L.Ambient = Color3.fromRGB(G.fill[1], G.fill[2], G.fill[3]) L.OutdoorAmbient = Color3.fromRGB(G.fill[1], G.fill[2], G.fill[3]) end
	end
	-- faces: the hub keeps resolved textures in ServerStorage.WH.Data, else the catalog decal
	local WHD = nil
	if game.ServerStorage:FindFirstChild("WH") and game.ServerStorage.WH:FindFirstChild("Data") then WHD = H:JSONDecode(require(game.ServerStorage.WH.Data:Clone())) end
	FACES = {}
	local cache = {}
	for actor, emos in HDR.faces do
		FACES[actor] = {}
		for emo, f in emos do
			local tex = WHD and WHD.faces[f.key] and WHD.faces[f.key].texture
			if not tex then
				if not cache[f.id] then
					local ok, r = pcall(function() return game:GetObjects("rbxassetid://" .. f.id)[1] end)
					local d = ok and r and (r:IsA("Decal") and r or r:FindFirstChildWhichIsA("Decal", true))
					cache[f.id] = d and d.Texture or ""
				end
				tex = cache[f.id]
			end
			-- 4.2: a face that does not load stops the setup (it used to keep the previous face on screen, audit K4)
			assert(tex and tex ~= "", "4.2: face " .. tostring(f.key) .. " (" .. tostring(f.id) .. ") of " .. actor .. " for " .. emo .. " did not load")
			FACES[actor][emo] = tex
		end
	end
	for _, m in whModels do m:Destroy() end
	pool, used, whModels = {}, {}, {}
	for _, name in HDR.actors do
		local m = A:FindFirstChild(name)
		assert(m, "actor " .. name .. " missing: run shots.py setup")
		models[name] = m
		rigs[name] = S.capture(m)
		makeTag(name)
		local t0 = HDR.tags[name]
		if t0 then for _, q in tags[name].labels do q.l.Text = t0 end end
	end
	return "bake player ready, " .. #HDR.actors .. " actors"
end

local function partFor(key, shape)
	local p = pool[key]
	if not p then
		p = Instance.new("Part") p.Name = key p.Anchored = true p.CanCollide = false p.CanQuery = false p.CanTouch = false p.CastShadow = false
		p.TopSurface = Enum.SurfaceType.Smooth p.BottomSurface = Enum.SurfaceType.Smooth p.Parent = FX
		pool[key] = p
	end
	local sh = (shape == 0 and Enum.PartType.Ball) or (shape == 2 and Enum.PartType.Cylinder) or Enum.PartType.Block
	if p.Shape ~= sh then p.Shape = sh end
	return p
end

function P.frame(t)
	local n = math.clamp(math.floor(t * HDR.fps + 1e-6), 0, #frames - 1)
	local f = frames[n + 1]
	-- camera: the portrait camera rolled 90 degrees for the landscape capture (studio-rec turns it back)
	local cam = workspace.CurrentCamera
	cam.CameraType = Enum.CameraType.Scriptable
	local c = f.c
	local v = cam.ViewportSize
	cam.FieldOfView = deg(2 * atan(tan(rad(c[13]) / 2) * v.Y / math.max(v.X, 1)))
	local ccf = cfOf(c, 1)
	cam.Focus = CFrame.new(c[14], c[15], c[16])
	cam.CFrame = ccf * CFrame.Angles(0, 0, rad(90))
	-- actors
	for i, name in HDR.actors do
		local a = f.a[i]
		local rig = rigs[name]
		if a == 0 then
			S.apply(rig, {}, CFrame.new(0, -600, 0))
		else
			local parts = {}
			for b, pn in BODY do parts[pn] = cfOf(a, 2 + (b - 1) * 12) end
			rig.torso.CFrame = parts.Torso
			local m = models[name]
			for p, who in rig.follow do
				if who == "Torso" then p.CFrame = parts.Torso * rig.rest[p]
				else
					local lp = m:FindFirstChild(who)
					p.CFrame = parts[who] * rig.rest[lp]:Inverse() * rig.rest[p]
				end
			end
			local tex = FACES[name] and FACES[name][a[1]]
			local dec = m.Head:FindFirstChild("face") or m.Head:FindFirstChildWhichIsA("Decal")
			assert(tex, "4.2: no face " .. tostring(a[1]) .. " for " .. name .. " in the baked header")
			assert(dec, "4.2: " .. name .. " has no face decal")
			if dec.Texture ~= tex then dec.Texture = tex end
		end
	end
	-- price tags
	local shown = {}
	for _, l in f.l do
		local actor = string.sub(l[1], 5)
		local tg = tags[actor]
		if tg then
			shown[actor] = true
			local text = l[2]
			local key = math.floor(l[15] * 1000 + 0.5)
			if tg.sizeKey ~= key then
				tg.sizeKey = key
				tg.board.Size = Vector3.new(l[15], l[16], l[17])
				for _, q in tg.labels do q.g.PixelsPerStud = l[24] end
			end
			if tg.text ~= text then
				tg.text = text
				local fg, bg = Color3.fromRGB(l[18], l[19], l[20]), Color3.fromRGB(l[21], l[22], l[23])
				tg.board.Color = bg
				for _, q in tg.labels do q.l.Text = text q.f.BackgroundColor3 = bg q.l.TextColor3 = fg end
			end
			tg.board.CFrame = cfOf(l, 3)
		end
	end
	for actor, tg in tags do if not shown[actor] then tg.board.CFrame = CFrame.new(0, -600, 0) end end
	-- props and effect parts
	local now = {}
	for _, r in f.p do
		now[r[1]] = true
		if type(r[2]) == "string" then
			-- a warehouse prop model (bake: shape "wh:<name>", size = scale k)
			local m = whModels[r[1]]
			if not m then
				local name = string.sub(r[2], 4)
				local src = game:GetService("ServerStorage").WH.Props:FindFirstChild(name)
				assert(src, "4.2: no warehouse prop " .. name)
				m = src:Clone() m.Name = r[1]
				for _, d in m:GetDescendants() do if d:IsA("BasePart") then d.Anchored = true d.CanCollide = false d.CanQuery = false d.CanTouch = false end end
				m:SetAttribute("BakeBase", m:GetScale())
				m.Parent = FX
				whModels[r[1]] = m
			end
			if m:GetAttribute("BakeK") ~= r[15] then m:ScaleTo(m:GetAttribute("BakeBase") * r[15]) m:SetAttribute("BakeK", r[15]) end
			m:PivotTo(cfOf(r, 3))
			continue
		end
		local p = partFor(r[1], r[2])
		local size = Vector3.new(r[15], r[16], r[17])
		if p.Size ~= size then p.Size = size end
		p.Color = Color3.fromRGB(r[18], r[19], r[20])
		local mat = Enum.Material[r[21]]
		if p.Material ~= mat then p.Material = mat end
		p.Transparency = r[22]
		p.CFrame = cfOf(r, 3)
	end
	for key, p in pool do if not now[key] and used[key] then p.CFrame = CFrame.new(0, -600, 0) end end
	for key, m in whModels do if not now[key] and used[key] then m:PivotTo(CFrame.new(0, -600, 0)) end end
	used = now
	workspace:SetAttribute("ShotIndex", n)
	return n
end

return P
