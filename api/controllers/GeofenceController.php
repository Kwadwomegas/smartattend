<?php
// ============================================================
// SmartAttend — Geofence Controller
// ============================================================

class GeofenceController {

    // GET /api/geofences
    public static function index(): void {
        AuthMiddleware::requireHR();
        $orgId    = AuthMiddleware::orgId();
        $branchId = $_GET['branch_id'] ?? null;

        $where  = ['g.organization_id = ?'];
        $params = [$orgId];

        if ($branchId !== null) {
            $where[] = '(g.branch_id = ? OR g.branch_id IS NULL)';
            $params[] = $branchId;
        }

        $whereSQL = implode(' AND ', $where);

        $rows = Database::fetchAll(
            "SELECT g.*, b.name AS branch_name
             FROM geofence_locations g
             LEFT JOIN branches b ON b.id = g.branch_id
             WHERE $whereSQL
             ORDER BY g.created_at DESC",
            $params
        );

        Response::success($rows);
    }

    // POST /api/geofences
    public static function store(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, [
            'name' => 'required|max:120',
            'type' => 'required|in:radius,polygon',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        if ($body['type'] === 'radius') {
            $vr = Validator::make($body, [
                'latitude'  => 'required|numeric',
                'longitude' => 'required|numeric',
                'radius'    => 'required|numeric',
            ]);
            if ($vr->fails()) Response::error('Validation failed', 422, $vr->errors());
        } else {
            if (empty($body['polygon_coords']) || !is_array($body['polygon_coords']) || count($body['polygon_coords']) < 3) {
                Response::error('polygon_coords must have at least 3 points', 422);
            }
        }

        $id = Database::insert('geofence_locations', [
            'uuid'            => Database::uuid(),
            'organization_id' => $orgId,
            'branch_id'       => $body['branch_id'] ?? null,
            'name'            => $body['name'],
            'type'            => $body['type'],
            'latitude'        => $body['latitude'] ?? null,
            'longitude'       => $body['longitude'] ?? null,
            'radius'          => $body['radius'] ?? 100,
            'polygon_coords'  => isset($body['polygon_coords']) ? json_encode($body['polygon_coords']) : null,
            'is_active'       => (int)($body['is_active'] ?? 1),
        ]);

        Response::success(['geofence_id' => $id], 'Geofence zone created successfully', 201);
    }

    // PUT /api/geofences/{id}
    public static function update(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $fence = Database::fetchOne(
            'SELECT id FROM geofence_locations WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$fence) Response::notFound('Geofence zone not found');

        $updateData = array_filter([
            'name'           => $body['name']       ?? null,
            'branch_id'      => $body['branch_id']  ?? null,
            'latitude'       => $body['latitude']   ?? null,
            'longitude'      => $body['longitude']  ?? null,
            'radius'         => $body['radius']     ?? null,
            'polygon_coords' => isset($body['polygon_coords']) ? json_encode($body['polygon_coords']) : null,
            'is_active'      => isset($body['is_active']) ? (int)$body['is_active'] : null,
        ], fn($v) => $v !== null);

        if (!empty($updateData)) {
            Database::update('geofence_locations', $updateData, 'id = ?', [$id]);
        }

        Response::success(null, 'Geofence zone updated successfully');
    }

    // DELETE /api/geofences/{id}
    public static function destroy(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $fence = Database::fetchOne(
            'SELECT id FROM geofence_locations WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$fence) Response::notFound('Geofence zone not found');

        Database::query('DELETE FROM geofence_locations WHERE id = ?', [$id]);
        Response::success(null, 'Geofence zone deleted successfully');
    }
}
