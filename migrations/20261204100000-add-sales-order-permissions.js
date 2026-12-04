'use strict';

const crypto = require('node:crypto');

function uuidFromCode(code) {
  const hash = crypto.createHash('md5').update(code).digest('hex');
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-${((parseInt(hash.slice(16,18),16) & 0x3f) | 0x80).toString(16)}${hash.slice(18,20)}-${hash.slice(20,32)}`;
}

/**
 * Permisos de Pedidos (entregable 2 de ventas, fase 4 del plan ERP; módulo `sales.orders`, servicio `sales-service`). Mismo patrón
 * que 20261202100000-add-quote-permissions.js.
 *
 *   - `sales_order:read`      ver pedidos y el widget de Inicio. Administrador, Supervisor, Vendedor, Contador y Solo lectura.
 *   - `sales_order:manage`    crear, editar, confirmar, anular y cerrar pedidos. Administrador, Supervisor y Vendedor.
 *   - `credit_limit:override` confirmar un pedido que pasa el cupo de crédito del cliente, con un motivo. Administrador.
 *
 * Los exige `sales-service` (`order-use-cases.ts`, `SALES_ORDER_READ` / `SALES_ORDER_MANAGE` / `CREDIT_LIMIT_OVERRIDE`) y la pantalla
 * de Pedidos: no son de adorno. `inventory:reserve` ya existe (20260910130000) y lo pone sales-service al reservar stock.
 */
const GRANTS = {
  'sales_order:read': ['Administrador', 'Supervisor', 'Vendedor', 'Contador', 'Solo lectura'],
  'sales_order:manage': ['Administrador', 'Supervisor', 'Vendedor'],
  'credit_limit:override': ['Administrador'],
};

const DESCRIPTIONS = {
  'sales_order:read': 'Ver pedidos de venta',
  'sales_order:manage': 'Crear, editar, confirmar, anular y cerrar pedidos de venta',
  'credit_limit:override': 'Confirmar pedidos que pasan el cupo de crédito del cliente',
};

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    const touchedRoles = new Set();

    for (const [code, roleNames] of Object.entries(GRANTS)) {
      const [resource, action] = code.split(':');
      const permId = uuidFromCode(code);

      await queryInterface.sequelize.query(
        `INSERT INTO permissions (id, code, resource, action, description)
         VALUES (:id, :code, :resource, :action, :description)
         ON DUPLICATE KEY UPDATE description = VALUES(description)`,
        { replacements: { id: permId, code, resource, action, description: DESCRIPTIONS[code] ?? null }, type: Sequelize.QueryTypes.INSERT }
      );

      await queryInterface.sequelize.query(
        `INSERT IGNORE INTO role_permissions (role_id, permission_id)
         SELECT r.id, :permId
         FROM roles r
         WHERE r.name IN (:roleNames)`,
        { replacements: { permId, roleNames } }
      );

      for (const r of roleNames) touchedRoles.add(r);
    }

    // Quien gana permisos refresca su token una vez: el próximo request responde TOKEN_STALE y el cliente recoge los permisos nuevos.
    await queryInterface.sequelize.query(
      `UPDATE users u
          JOIN user_roles ur ON ur.user_id = u.id
          JOIN roles r ON r.id = ur.role_id
          SET u.permissions_version = u.permissions_version + 1
        WHERE r.name IN (:roleNames)`,
      { replacements: { roleNames: [...touchedRoles] } }
    );
  },

  async down(queryInterface) {
    const permIds = Object.keys(GRANTS).map(uuidFromCode);
    await queryInterface.sequelize.query(
      `DELETE rp FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
       WHERE rp.permission_id IN (:permIds)
         AND r.name IN ('Administrador','Supervisor','Vendedor','Contador','Solo lectura')`,
      { replacements: { permIds } }
    );
    await queryInterface.sequelize.query('DELETE FROM permissions WHERE id IN (:permIds)', { replacements: { permIds } });
  },
};
